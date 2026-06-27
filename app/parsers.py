from __future__ import annotations

import io
import logging
import os
from pathlib import Path
from typing import Callable

import fitz
import pandas as pd
import pytesseract

from PIL import Image
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from docx import Document
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph as DocxParagraph
from docx.table import Table as DocxTable
from faster_whisper import WhisperModel


logger = logging.getLogger(__name__)

# pytesseract shells out to the tesseract binary, which is NOT on PATH on this
# machine (winget installs it without updating PATH). Point at it explicitly:
# honour $TESSERACT_CMD, else fall back to the standard Windows install path.
_TESSERACT_CMD = os.getenv("TESSERACT_CMD") or r"C:\Program Files\Tesseract-OCR\tesseract.exe"
if os.path.exists(_TESSERACT_CMD):
    pytesseract.pytesseract.tesseract_cmd = _TESSERACT_CMD


SUPPORTED_EXTENSIONS = {
    ".pdf", ".docx", ".xlsx", ".xls", ".png", ".jpg", ".jpeg", ".pptx",
    ".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v",
}

WHISPER_MODEL_SIZE = "base"      # bump to "small" / "large-v3" for accuracy (slower)
WHISPER_DEVICE = "cpu"           # "cuda" + compute_type="float16" if you have a GPU
WHISPER_COMPUTE_TYPE = "int8"    # int8 is the CPU-friendly quantized path


whisper_model = WhisperModel(
    WHISPER_MODEL_SIZE,
    device=WHISPER_DEVICE,
    compute_type=WHISPER_COMPUTE_TYPE,
    download_root="./models",    # same cache dir your reranker uses
)


def perform_ocr(image: Image.Image) -> str:
    """
    Extract text from an image using Tesseract OCR.

    Degrades gracefully: if the tesseract binary is missing or OCR fails, log a
    warning and return "" so a single image-only page can't 500 the whole
    upload. Other pages (and other extractors) still succeed.
    """

    try:
        return pytesseract.image_to_string(image).strip()
    except pytesseract.TesseractNotFoundError:
        logger.warning(
            "Tesseract binary not found (set TESSERACT_CMD or install Tesseract-OCR); "
            "skipping OCR for this image."
        )
        return ""
    except Exception as e:
        logger.warning(f"OCR failed for an image, skipping it: {e}")
        return ""

def _format_timestamp(seconds: float) -> str:
    total = int(seconds)
    hours, remainder = divmod(total, 3600)
    minutes, secs = divmod(remainder, 60)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}"



def extract_text_from_video(
    file_path: str | Path,
) -> list[dict]:
    """
    Transcribe a video's audio track into timestamped segments.
    Returns a list of dicts: {"page": str ("HH:MM:SS"), "text": str}.
    Audio is decoded directly from the video container by PyAV.
    Skips empty/silent segments.
    """

    segments, _ = whisper_model.transcribe(
        str(file_path),
        beam_size=5,
        vad_filter=True,
    )

    results: list[dict] = []

    for segment in segments:
        text = segment.text.strip()
        if text:
            results.append(
                {"page": _format_timestamp(segment.start), "text": text}
            )

    return results

def extract_text_from_pdf(
    file_path: str | Path,
    use_ocr: bool = True,
    min_text_length: int = 20,
) -> list[dict]:
    """
    Extract text from PDF pages.
    Returns a list of dicts: {"page": int (1-based), "text": str}.
    Falls back to OCR if page text is too small.
    Skips blank pages.
    """

    pages = []

    with fitz.open(file_path) as doc:

        for page_number, page in enumerate(doc, start=1):

            text = page.get_text().strip()

            if use_ocr and len(text) < min_text_length:

                pix = page.get_pixmap()

                image = Image.frombytes(
                    "RGB",
                    [pix.width, pix.height],
                    pix.samples,
                )

                text = perform_ocr(image)

            if text.strip():
                pages.append({"page": page_number, "text": text})

    return pages


def extract_text_from_excel(
    file_path: str | Path,
) -> list[dict]:
    """
    Convert Excel rows into readable text.
    Returns a list of dicts: {"page": str (sheet name), "text": str}.
    Skips empty sheets.
    """

    excel = pd.ExcelFile(file_path)

    segments = []

    for sheet_name in excel.sheet_names:

        df = excel.parse(sheet_name).fillna("")

        rows = []

        for _, row in df.iterrows():

            row_text = []

            for column in df.columns:

                value = row[column]

                row_text.append(
                    f"{column}: {value}"
                )

            rows.append(" | ".join(row_text))

        text = "\n".join(rows)

        if text.strip():
            segments.append({"page": sheet_name, "text": text})

    return segments


def extract_text_from_docx(
    file_path: str | Path,
) -> list[dict]:
    """
    Extract text from DOCX paragraphs and tables, preserving document order.
    Detects hard page breaks and splits into per-page segments.
    Returns a list of dicts: {"page": int (1-based) | None, "text": str}.
    If no hard page breaks are found, returns a single segment with page=None.
    """

    doc = Document(file_path)

    pages: list[dict] = []
    current_lines: list[str] = []
    current_page: int = 1

    def flush() -> None:
        if current_lines:
            pages.append(
                {"page": current_page, "text": "\n".join(current_lines)}
            )

    for child in doc.element.body:

        if child.tag == qn("w:p"):

            # Check for hard page break in any run of this paragraph
            has_page_break = any(
                br.get(qn("w:type")) == "page"
                for run in child.findall(qn("w:r"))
                for br in run.findall(qn("w:br"))
            )

            if has_page_break:
                flush()
                current_lines = []
                current_page += 1

            para_text = DocxParagraph(child, doc).text.strip()

            if para_text:
                current_lines.append(para_text)

        elif child.tag == qn("w:tbl"):

            for row in DocxTable(child, doc).rows:

                row_data = [cell.text.strip() for cell in row.cells]

                current_lines.append(" | ".join(row_data))

    flush()

    # Fallback: no hard page breaks — return single segment with page=None
    if not pages:
        all_text = "\n".join(
            p.text.strip() for p in doc.paragraphs if p.text.strip()
        )
        return [{"page": None, "text": all_text}]

    return pages


def extract_text_from_image(
    file_path: str | Path,
) -> list[dict]:
    """
    OCR extraction from image files.
    Returns a single-element list: [{"page": None, "text": str}].
    """

    image = Image.open(file_path)

    return [{"page": None, "text": perform_ocr(image)}]


def extract_text_from_pptx(
    file_path: str | Path,
    use_ocr: bool = True,
) -> list[dict]:
    """
    Extract text and image OCR from PowerPoint.
    Returns a list of dicts: {"page": int (1-based slide number), "text": str}.
    Skips slides with no extractable text.
    """

    presentation = Presentation(file_path)

    slides = []

    for slide_index, slide in enumerate(
        presentation.slides,
        start=1,
    ):

        slide_content = []

        for shape in slide.shapes:

            # Normal text
            if hasattr(shape, "text"):

                text = shape.text.strip()

                if text:
                    slide_content.append(text)

            # Images via OCR
            if (
                use_ocr
                and shape.shape_type
                == MSO_SHAPE_TYPE.PICTURE
            ):

                image_bytes = shape.image.blob

                image = Image.open(
                    io.BytesIO(image_bytes)
                )

                ocr_text = perform_ocr(image)

                if ocr_text:
                    slide_content.append(
                        f"OCR: {ocr_text}"
                    )

        text = "\n".join(slide_content)

        if text.strip():
            slides.append({"page": slide_index, "text": text})

    return slides


PARSERS: dict[str, Callable] = {
    ".pdf": extract_text_from_pdf,
    ".docx": extract_text_from_docx,
    ".xlsx": extract_text_from_excel,
    ".xls": extract_text_from_excel,
    ".png": extract_text_from_image,
    ".jpg": extract_text_from_image,
    ".jpeg": extract_text_from_image,
    ".pptx": extract_text_from_pptx,
    ".mp4": extract_text_from_video,
    ".mov": extract_text_from_video,
    ".mkv": extract_text_from_video,
    ".webm": extract_text_from_video,
    ".avi": extract_text_from_video,
    ".m4v": extract_text_from_video,
}


def extract_text(file_path: str | Path) -> list[dict]:
    """
    Dispatch to the appropriate parser based on file extension.
    Returns a list of page segments: [{"page": int|str|None, "text": str}, ...].
    """

    extension = Path(file_path).suffix.lower()

    parser = PARSERS.get(extension)

    if not parser:

        raise ValueError(
            f"Unsupported file type: {extension}"
        )

    return parser(file_path)
