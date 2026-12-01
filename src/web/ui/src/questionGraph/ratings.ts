import type { NodeRating, Ratings } from "./types";

export const RATINGS_KEY = "health-model-question-graph.ratings.v1";

function isRating(value: unknown): value is NodeRating {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const rating = value as Record<string, unknown>;
  return Number.isInteger(rating.score) &&
    typeof rating.score === "number" &&
    rating.score >= 1 &&
    rating.score <= 5 &&
    typeof rating.note === "string" &&
    typeof rating.updatedAt === "string";
}

export function parseRatings(value: string | null): { readonly ratings: Ratings; readonly error: string | null } {
  if (value === null) return { ratings: {}, error: null };
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) ||
        !Object.values(parsed).every(isRating)) {
      return { ratings: {}, error: "Saved ratings did not match the expected format. They were not loaded." };
    }
    return { ratings: parsed as Ratings, error: null };
  } catch (error) {
    return { ratings: {}, error: error instanceof Error ? "Saved ratings could not be read: " + error.message : "Saved ratings could not be read." };
  }
}

export function loadRatings(
  getStorage: () => Pick<Storage, "getItem">,
): { readonly ratings: Ratings; readonly error: string | null } {
  try {
    return parseRatings(getStorage().getItem(RATINGS_KEY));
  } catch (error) {
    return {
      ratings: {},
      error: error instanceof Error ? "Ratings could not be loaded: " + error.message : "Ratings could not be loaded.",
    };
  }
}

export function saveRatings(
  getStorage: () => Pick<Storage, "setItem">,
  ratings: Ratings,
): string | null {
  try {
    getStorage().setItem(RATINGS_KEY, JSON.stringify(ratings));
    return null;
  } catch (error) {
    return error instanceof Error ? "Ratings could not be saved: " + error.message : "Ratings could not be saved.";
  }
}
