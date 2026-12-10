#!/usr/bin/env python3
"""Crop full-page builder captures to the model-only view."""

from __future__ import annotations

import argparse
import json
import struct
import zlib
from dataclasses import dataclass
from pathlib import Path


PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
MIN_MODEL_HEIGHT = 900
MAX_MODEL_HEIGHT = 1800
MAX_SCAN_HEIGHT = 2200
MIN_MODEL_WIDTH = 1000
MAX_MODEL_WIDTH = 1200
FULL_CAPTURE_WIDTH = 1600
PAGE_BACKGROUND = (12, 14, 15)


class CropError(ValueError):
    """Report an unsupported PNG or an unknown page frame."""


@dataclass(frozen=True)
class PngImage:
    width: int
    height: int
    rows: tuple[bytes, ...]


def read_png(path: str | Path, *, max_rows: int | None = None) -> PngImage:
    """Read a non-interlaced RGB PNG with the standard library."""
    try:
        data = Path(path).read_bytes()
    except OSError as error:
        raise CropError(f"Cannot read {Path(path).name}: {error}") from error
    if not data.startswith(PNG_SIGNATURE):
        raise CropError(f"{Path(path).name} is not a PNG.")

    offset = len(PNG_SIGNATURE)
    compressed: list[bytes] = []
    width = height = 0
    while offset < len(data):
        if offset + 12 > len(data):
            raise CropError("The PNG chunk table is incomplete.")
        length = struct.unpack(">I", data[offset : offset + 4])[0]
        chunk_type = data[offset + 4 : offset + 8]
        chunk = data[offset + 8 : offset + 8 + length]
        offset += length + 12
        if len(chunk) != length:
            raise CropError("The PNG chunk data is incomplete.")
        if chunk_type == b"IHDR":
            if len(chunk) != 13:
                raise CropError("The PNG header is malformed.")
            width, height, depth, color, compression, filtering, interlace = (
                struct.unpack(">IIBBBBB", chunk)
            )
            if (depth, color, compression, filtering, interlace) != (8, 2, 0, 0, 0):
                raise CropError("The crop utility supports 8-bit RGB PNG files only.")
        elif chunk_type == b"IDAT":
            compressed.append(chunk)
        elif chunk_type == b"IEND":
            break

    if not width or not height or not compressed:
        raise CropError("The PNG has no image data.")
    try:
        raw = zlib.decompress(b"".join(compressed))
    except zlib.error as error:
        raise CropError(f"The PNG data is invalid: {error}") from error

    row_size = width * 3
    wanted = min(height, max_rows) if max_rows is not None else height
    expected = (row_size + 1) * wanted
    if len(raw) < expected:
        raise CropError("The PNG scanlines are incomplete.")

    rows: list[bytes] = []
    previous = bytearray(row_size)
    offset = 0
    for _ in range(wanted):
        filter_type = raw[offset]
        row = bytearray(raw[offset + 1 : offset + 1 + row_size])
        offset += row_size + 1
        _unfilter(row, previous, filter_type)
        rows.append(bytes(row))
        previous = row
    return PngImage(width=width, height=height, rows=tuple(rows))


def locate_model_crop(path: str | Path) -> int:
    """Return the row that starts the document section."""
    image = read_png(path, max_rows=min(MAX_SCAN_HEIGHT, _png_height(path)))
    if image.height <= MAX_MODEL_HEIGHT:
        if len(image.rows) < MIN_MODEL_HEIGHT or not has_graph_content(image):
            raise CropError(f"{Path(path).name} does not look like a model capture.")
        return image.height

    separator = _find_separator(image)
    if separator is None:
        raise CropError(
            f"{Path(path).name} has unknown framing; the plan section was not found."
        )
    return separator


def has_graph_content(image: PngImage) -> bool:
    """Check that the frame has the dark model canvas and visible graph marks."""
    if len(image.rows) < MIN_MODEL_HEIGHT:
        return False
    color_pixels = 0
    dark_pixels = 0
    for row in image.rows[300::12]:
        for offset in range(0, len(row), 36):
            red, green, blue = row[offset : offset + 3]
            if max(red, green, blue) - min(red, green, blue) >= 12:
                color_pixels += 1
            if max(red, green, blue) < 35:
                dark_pixels += 1
    return color_pixels >= 20 and dark_pixels >= 500


def crop_model_screenshot(path: str | Path) -> dict[str, int]:
    """Replace one screenshot with the model-only frame."""
    source = Path(path)
    bottom = locate_model_crop(source)
    image = read_png(source, max_rows=bottom)
    right = _locate_model_right(image)
    output = source.with_name(f"{source.name}.crop")
    _write_png(output, right, tuple(row[: right * 3] for row in image.rows[:bottom]))
    output.replace(source)
    return {"width": right, "height": bottom}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("screenshots", nargs="*", type=Path)
    arguments = parser.parse_args()
    paths = arguments.screenshots or sorted(
        (
            Path(__file__).resolve().parents[3]
            / "docs"
            / "decgenui-lab-evals"
            / "screenshots"
        ).glob("*.png")
    )
    if len(paths) != 10:
        parser.error(f"Expected 10 screenshots, found {len(paths)}.")

    results = []
    for path in paths:
        try:
            dimensions = crop_model_screenshot(path)
        except CropError as error:
            parser.error(str(error))
        results.append({"file": path.name, **dimensions})
    print(json.dumps(results, indent=2))
    return 0


def _find_separator(image: PngImage) -> int | None:
    run_start: int | None = None
    for index, row in enumerate(image.rows):
        uniform_dark = _is_uniform_dark_row(row)
        if index >= 1000 and uniform_dark:
            if run_start is None:
                run_start = index
            if index - run_start + 1 >= 12:
                return run_start
        elif run_start is not None:
            run_start = None
    return None


def _locate_model_right(image: PngImage) -> int:
    if MIN_MODEL_WIDTH <= image.width <= MAX_MODEL_WIDTH:
        if not has_graph_content(image):
            raise CropError("The cropped frame has no visible graph.")
        return image.width
    if image.width != FULL_CAPTURE_WIDTH:
        raise CropError(
            f"The screenshot width {image.width} does not match the model capture."
        )

    sample_rows = range(370, min(len(image.rows), 1350), 8)
    run_start: int | None = None
    for column in range(image.width // 2, image.width):
        is_background = (
            sum(
                tuple(image.rows[row][column * 3 : column * 3 + 3])
                == PAGE_BACKGROUND
                for row in sample_rows
            )
            / len(range(370, min(len(image.rows), 1350), 8))
            >= 0.95
        )
        if is_background:
            if run_start is None:
                run_start = column
        elif run_start is not None:
            width = column - run_start
            if 12 <= width <= 32 and MIN_MODEL_WIDTH <= run_start <= MAX_MODEL_WIDTH:
                return run_start
            run_start = None
    raise CropError("The chat gutter was not found in the screenshot.")


def _is_uniform_dark_row(row: bytes) -> bool:
    first = row[:3]
    if max(first) >= 40:
        return False
    return all(row[offset : offset + 3] == first for offset in range(3, len(row), 3))


def _unfilter(row: bytearray, previous: bytes | bytearray, filter_type: int) -> None:
    if filter_type == 0:
        return
    if filter_type == 1:
        for index in range(3, len(row)):
            row[index] = (row[index] + row[index - 3]) & 0xFF
        return
    if filter_type == 2:
        for index in range(len(row)):
            row[index] = (row[index] + previous[index]) & 0xFF
        return
    if filter_type == 3:
        for index in range(len(row)):
            left = row[index - 3] if index >= 3 else 0
            row[index] = (row[index] + ((left + previous[index]) // 2)) & 0xFF
        return
    if filter_type == 4:
        for index in range(len(row)):
            left = row[index - 3] if index >= 3 else 0
            above = previous[index]
            upper_left = previous[index - 3] if index >= 3 else 0
            row[index] = (
                row[index] + _paeth(left, above, upper_left)
            ) & 0xFF
        return
    raise CropError(f"PNG filter {filter_type} is not supported.")


def _paeth(left: int, above: int, upper_left: int) -> int:
    prediction = left + above - upper_left
    left_distance = abs(prediction - left)
    above_distance = abs(prediction - above)
    upper_left_distance = abs(prediction - upper_left)
    if left_distance <= above_distance and left_distance <= upper_left_distance:
        return left
    if above_distance <= upper_left_distance:
        return above
    return upper_left


def _write_png(path: Path, width: int, rows: tuple[bytes, ...]) -> None:
    raw = b"".join(b"\x00" + row for row in rows)
    chunks = [
        _chunk(b"IHDR", struct.pack(">IIBBBBB", width, len(rows), 8, 2, 0, 0, 0)),
        _chunk(b"IDAT", zlib.compress(raw, 9)),
        _chunk(b"IEND", b""),
    ]
    path.write_bytes(PNG_SIGNATURE + b"".join(chunks))


def _chunk(kind: bytes, data: bytes) -> bytes:
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    )


def _png_height(path: str | Path) -> int:
    data = Path(path).read_bytes()[:24]
    if len(data) != 24 or data[:8] != PNG_SIGNATURE:
        raise CropError(f"{Path(path).name} is not a PNG.")
    return struct.unpack(">II", data[16:24])[1]


if __name__ == "__main__":
    raise SystemExit(main())
