import { describe, expect, it } from "vitest";
import {
  A2UI_BASIC_CATALOG_ID,
  a2uiPlayerReducer,
  createA2uiReplayState,
  type A2uiReplayState,
  renderA2uiSurface,
  splitNdjson,
} from "./a2uiReplay";

const upstreamSimpleTextMessages = [
  {
    version: "1.0",
    createSurface: {
      surfaceId: "gallery-simple-text",
      catalogId: A2UI_BASIC_CATALOG_ID,
    },
  },
  {
    version: "1.0",
    updateComponents: {
      surfaceId: "gallery-simple-text",
      components: [
        {
          id: "root",
          component: "Text",
          text: "# Hello, Minimal Catalog!",
        },
      ],
    },
  },
] as const;

function play(source: string, count = Number.POSITIVE_INFINITY): A2uiReplayState {
  let state = a2uiPlayerReducer(createA2uiReplayState(), {
    type: "load",
    source,
  });
  while (state.cursor < state.lines.length && state.cursor < count) {
    state = a2uiPlayerReducer(state, { type: "next" });
  }
  return state;
}

describe("A2UI scoped native replay", () => {
  it("replays the independently sourced upstream simple-text example", () => {
    // Minimal transcription from a2ui-project/a2ui, pinned at
    // e832da6f4c03324164b0ce31fb73533c7ebb428d:
    // catalogs/basic/v1/examples/scaffold-simple-text.json (Apache-2.0).
    const source = upstreamSimpleTextMessages
      .map((message) => JSON.stringify(message))
      .join("\n");
    const state = play(source);

    expect(state.frames.map((frame) => frame.status)).toEqual([
      "accepted",
      "accepted",
    ]);
    expect(state.surface?.surfaceId).toBe("gallery-simple-text");
    expect(state.frames[0]?.before).toEqual({
      state: null,
      rendered: null,
    });
    expect(state.frames[1]?.after.rendered).toEqual({
      component: "Text",
      id: "root",
      state: "resolved",
      text: "# Hello, Minimal Catalog!",
      variant: "body",
      weight: undefined,
    });
    expect(state.frames[0]?.raw).toBe(JSON.stringify(upstreamSimpleTextMessages[0]));
  });

  it("keeps component and surface data updates separate while resolving paths", () => {
    const source = [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "reviewed-plan",
          catalogId: A2UI_BASIC_CATALOG_ID,
        },
      },
      {
        version: "1.0",
        updateDataModel: {
          surfaceId: "reviewed-plan",
          path: "/preview",
          value: { summary: "Before" },
        },
      },
      {
        version: "1.0",
        updateComponents: {
          surfaceId: "reviewed-plan",
          components: [
            {
              id: "root",
              component: "Column",
              children: ["summary"],
            },
            {
              id: "summary",
              component: "Text",
              text: { "@path": "/preview/summary" },
            },
          ],
        },
      },
      {
        version: "1.0",
        updateDataModel: {
          surfaceId: "reviewed-plan",
          path: "/preview",
          value: { summary: "After", model: { entities: 2 } },
        },
      },
    ]
      .map((message) => JSON.stringify(message))
      .join("\n");

    const beforeComponents = play(source, 2);
    expect(beforeComponents.surface?.components).toEqual([]);
    expect(beforeComponents.surface?.dataModel).toEqual({
      preview: { summary: "Before" },
    });
    expect(renderA2uiSurface(beforeComponents.surface)).toBeNull();

    const withPreview = a2uiPlayerReducer(beforeComponents, { type: "next" });
    expect(withPreview.frames[2]?.after.rendered).toEqual({
      component: "Column",
      id: "root",
      children: [
        {
          component: "Text",
          id: "summary",
          state: "resolved",
          text: "Before",
          binding: "/preview/summary",
          variant: "body",
          weight: undefined,
        },
      ],
      justify: undefined,
      align: undefined,
      weight: undefined,
    });

    const after = a2uiPlayerReducer(withPreview, { type: "next" });
    expect(after.frames[3]?.before.rendered).not.toEqual(
      after.frames[3]?.after.rendered,
    );
    expect(after.surface?.components).toEqual(withPreview.surface?.components);
    expect(after.surface?.dataModel).toEqual({
      preview: {
        summary: "After",
        model: { entities: 2 },
      },
    });
    const rendered = after.frames[3]?.after.rendered;
    expect(rendered?.component).toBe("Column");
    if (rendered?.component !== "Column") throw new Error("Expected a Column.");
    expect(rendered.children[0]?.component).toBe("Text");
    if (rendered.children[0]?.component !== "Text") {
      throw new Error("Expected a Text child.");
    }
    expect(rendered.children[0].text).toBe("After");
  });

  it.each([
    {
      name: "malformed JSON",
      messages: ['{"version":"1.0","createSurface":'],
      diagnostic: "Malformed JSON",
    },
    {
      name: "wrong version",
      messages: [
        JSON.stringify({
          version: "0.8",
          createSurface: {
            surfaceId: "bad-version",
            catalogId: A2UI_BASIC_CATALOG_ID,
          },
        }),
      ],
      diagnostic: 'expected "1.0"',
    },
    {
      name: "invalid binding pointer escape",
      messages: [
        ...upstreamSimpleTextMessages
          .slice(0, 1)
          .map((message) => JSON.stringify(message)),
        JSON.stringify({
          version: "1.0",
          updateComponents: {
            surfaceId: "gallery-simple-text",
            components: [
              {
                id: "root",
                component: "Text",
                text: { "@path": "/invalid~2escape" },
              },
            ],
          },
        }),
      ],
      diagnostic: "JSON Pointer '~' escapes",
    },
    {
      name: "unknown catalog",
      messages: [
        JSON.stringify({
          version: "1.0",
          createSurface: {
            surfaceId: "unknown-catalog",
            catalogId: "https://example.test/catalog.json",
          },
        }),
      ],
      diagnostic: "Unknown catalog",
    },
    {
      name: "update before createSurface",
      messages: [
        JSON.stringify({
          version: "1.0",
          updateDataModel: {
            surfaceId: "missing",
            path: "/value",
            value: "wrong order",
          },
        }),
      ],
      diagnostic: "createSurface must come before updates",
    },
    {
      name: "component outside the Basic Column/Text scope",
      messages: [
        ...upstreamSimpleTextMessages
          .slice(0, 1)
          .map((message) => JSON.stringify(message)),
        JSON.stringify({
          version: "1.0",
          updateComponents: {
            surfaceId: "gallery-simple-text",
            components: [
              {
                id: "root",
                component: "Button",
                child: "label",
                action: { event: { name: "click" } },
              },
            ],
          },
        }),
      ],
      diagnostic: "outside this player's Column/Text scope",
    },
    {
      name: "missing canonical root",
      messages: [
        ...upstreamSimpleTextMessages
          .slice(0, 1)
          .map((message) => JSON.stringify(message)),
        JSON.stringify({
          version: "1.0",
          updateComponents: {
            surfaceId: "gallery-simple-text",
            components: [{ id: "heading", component: "Text", text: "Hello" }],
          },
        }),
      ],
      diagnostic: "canonical 'root'",
    },
    {
      name: "missing Column child",
      messages: [
        ...upstreamSimpleTextMessages
          .slice(0, 1)
          .map((message) => JSON.stringify(message)),
        JSON.stringify({
          version: "1.0",
          updateComponents: {
            surfaceId: "gallery-simple-text",
            components: [
              { id: "root", component: "Column", children: ["missing"] },
            ],
          },
        }),
      ],
      diagnostic: "references missing child 'missing'",
    },
  ])("rejects $name without changing accepted state", ({ messages, diagnostic }) => {
    const state = play(messages.join("\n"));
    const rejected = state.frames.at(-1);

    expect(rejected?.status).toBe("rejected");
    expect(rejected?.raw).toBe(messages.at(-1));
    expect(rejected?.diagnostic).toContain(diagnostic);
    expect(rejected?.after).toEqual(rejected?.before);
  });

  it("preserves invalid line bytes and can step backward or reset", () => {
    const invalid = '  not-json  ';
    const state = play(
      `${JSON.stringify(upstreamSimpleTextMessages[0])}\n${invalid}`,
    );
    expect(state.frames[1]?.raw).toBe(invalid);
    expect(state.cursor).toBe(2);

    const back = a2uiPlayerReducer(state, { type: "back" });
    expect(back.cursor).toBe(1);
    expect(back.surface?.surfaceId).toBe("gallery-simple-text");

    const reset = a2uiPlayerReducer(back, { type: "reset" });
    expect(reset.cursor).toBe(0);
    expect(reset.surface).toBeNull();
    expect(reset.lines).toHaveLength(2);
    expect(reset.frames).toEqual([]);
  });

  it("splits NDJSON once per physical line without trimming content", () => {
    expect(splitNdjson('one\r\ntwo  \n\n')).toEqual(["one", "two  ", ""]);
    expect(splitNdjson("")).toEqual([]);
  });
});
