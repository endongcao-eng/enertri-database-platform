"""Read a template into addressable fields and write a separate native copy."""

import hashlib
import re
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from fastapi import HTTPException

from .template_router import _template_path

SLOT = re.compile(r"\{\{([^{}\n]{1,60})\}\}|[_＿]{2,}|[☐□]")
MENTOR = re.compile(
    r"指导老师|导师|教师|评语|审核|学院意见|审批|签字|签名|签章|teacher|mentor|signature", re.I
)


def candidate(key, label, **opts):
    label = label.strip(" :：_＿")[:80] or "填写项"
    kind = (
        "check"
        if re.search(r"是否|同意|勾选|☐|□", label)
        else ("date" if re.search("日期|年月日|date", label, re.I) else "text")
    )
    return (
        dict(
            key=key,
            label=label,
            kind=kind,
            required=False,
            options=[],
            role="teacher" if MENTOR.search(label) else "student",
        )
        | opts
    )


def load(item):
    path = _template_path(item)
    ext = Path(item.file.original_name).suffix.lower().lstrip(".")
    if ext not in {"pdf", "docx", "xlsx"} or path.stat().st_size > 12 * 1024**2:
        raise HTTPException(422, "在线填写支持 12 MB 内的 PDF、DOCX 和 XLSX")
    raw = path.read_bytes()
    return ext, raw, hashlib.sha256(raw).hexdigest()


def edit(ext, raw, values=None, *, ocr=False, image=None):
    info = dict(format=ext, grids=[], pages=[], candidates=[])
    try:
        if ext == "pdf":
            return pdf(raw, info, values, ocr, image)
        with ZipFile(BytesIO(raw)) as archive:
            if sum(x.file_size for x in archive.infolist()) > 64 * 1024**2:
                raise HTTPException(422, "解压后模板过大")
        if ext == "docx":
            return word(raw, info, values)
        return excel(raw, info, values)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, "无法处理此模板，请检查文件格式、加密状态与字段位置") from exc


def slot(info, key, text, previous, allow_blank=True):
    match = SLOT.search(text)
    label = ""
    if match:
        label = match.group(1) or text[: match.start()] or previous or text
    elif not text.strip() and allow_blank:
        label = previous
    elif text.rstrip().endswith((":", "：")) and not allow_blank:
        label = text
    else:
        return dict(text=text)
    if label and len(info["candidates"]) < 180:
        info["candidates"].append(
            candidate(key, label, **({"kind": "check"} if "□" in text or "☐" in text else {}))
        )
    return dict(key=key, text=text, label=label)


def insert(paragraph, value):
    match = SLOT.search(paragraph.text)
    if not match:
        if paragraph.runs and not paragraph.text.strip():
            paragraph.runs[0].text = value
        else:
            paragraph.add_run(value)
        return
    pos = 0
    for run in paragraph.runs:
        end = pos + len(run.text)
        if end > match.start() and pos < match.end():
            run.text = (
                run.text[: max(0, match.start() - pos)]
                + (value if pos <= match.start() else "")
                + run.text[max(0, match.end() - pos) :]
            )
        pos = end


def word(raw, info, values):
    from docx import Document

    doc = Document(BytesIO(raw))
    rows = []
    for i, p in enumerate(doc.paragraphs):
        if not p.text.strip():
            continue
        key = f"p{i}"
        rows.append([slot(info, key, p.text, "", False)])
        if values and key in values:
            insert(p, values[key])
    if rows:
        info["grids"].append(dict(title="正文", rows=rows))
    for t, table in enumerate(doc.tables):
        if len(table.rows) * len(table.columns) > 8000 or t > 24:
            raise HTTPException(422, "表格过大，请拆分模板")
        rows, seen = [], set()
        for r, row in enumerate(table.rows):
            previous, cells = "", []
            for c, cell in enumerate(row.cells):
                if cell._tc in seen:
                    cells.append(dict(text="", merged=True))
                    continue
                seen.add(cell._tc)
                key = f"t{t}r{r}c{c}"
                p = next((p for p in cell.paragraphs if SLOT.search(p.text)), cell.paragraphs[0])
                if cell.tables or cell._tc.xpath(".//w:drawing|.//w:fldChar|.//w:sdt"):
                    cells.append(dict(text=cell.text))
                else:
                    cells.append(slot(info, key, cell.text, previous))
                    if values and key in values:
                        insert(p, values[key])
                previous = cell.text.strip() if "key" not in cells[-1] else ""
            rows.append(cells)
        info["grids"].append(dict(title=f"表 {t + 1}", rows=rows))
    if values is None:
        return info
    out = BytesIO()
    doc.save(out)
    return out.getvalue()


def excel(raw, info, values):
    from openpyxl import load_workbook
    from openpyxl.cell.cell import MergedCell
    from openpyxl.utils import get_column_letter

    book = load_workbook(BytesIO(raw), data_only=False)
    count = 0
    for s, sheet in enumerate(book.worksheets):
        if sheet.sheet_state != "visible":
            continue
        count += sheet.max_row * sheet.max_column
        if count > 18000 or sheet.max_column > 80 or sheet.max_row > 600:
            raise HTTPException(422, "在线填写仅支持中小型工作表")
        hidden = set()
        for key, dim in sheet.column_dimensions.items():
            if dim.hidden:
                dim.reindex()
                hidden.update(range(dim.min, dim.max + 1))
        options = [
            dv
            for dv in sheet.data_validations.dataValidation
            if dv.type == "list" and (dv.formula1 or "").startswith('"')
        ]
        rows = []
        for r, row in enumerate(sheet.iter_rows(), 1):
            if sheet.row_dimensions[r].hidden:
                continue
            previous, cells = "", []
            for c, cell in enumerate(row, 1):
                if c in hidden:
                    previous = ""
                    continue
                text = str(cell.value) if cell.value is not None else ""
                key = f"s{s}_{get_column_letter(c)}{r}"
                if (
                    isinstance(cell, MergedCell)
                    or cell.data_type == "f"
                    or (sheet.protection.sheet and cell.protection.locked)
                ):
                    cells.append(dict(text=text, merged=isinstance(cell, MergedCell)))
                else:
                    cells.append(slot(info, key, text, previous))
                    for dv in options:
                        if (
                            cell.coordinate in dv
                            and cells[-1].get("key")
                            and previous
                            and info["candidates"]
                            and info["candidates"][-1]["key"] == key
                        ):
                            info["candidates"][-1].update(
                                kind="select", options=dv.formula1.strip('"').split(",")
                            )
                            break
                    if values and key in values:
                        value = values[key]
                        cell.value = (
                            SLOT.sub(lambda _: value, text, count=1) if SLOT.search(text) else value
                        )
                        cell.data_type = "s"
                cells[-1]["address"] = cell.coordinate
                previous = text.strip() if "key" not in cells[-1] and cell.data_type != "f" else ""
            rows.append(cells)
        info["grids"].append(dict(title=sheet.title, rows=rows))
    if values is None:
        return info
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def pdf(raw, info, values, ocr, image):
    import fitz

    with fitz.open(stream=raw, filetype="pdf") as doc:
        if doc.needs_pass or len(doc) > 24 or not len(doc):
            raise HTTPException(422, "请使用未加密、24 页以内的 PDF")
        for page in doc:
            rotation = page.rotation
            page.set_rotation(0)
            w, h = page.rect.width, page.rect.height
            n = page.number
            if max(w, h) > 2400:
                raise HTTPException(422, "PDF 页面尺寸过大")
            if image is not None:
                if image == n:
                    return page.get_pixmap(matrix=fitz.Matrix(1.6, 1.6), annots=False).tobytes("png")
                continue
            info["pages"].append(dict(w=w, h=h))
            widgets = list(page.widgets() or [])
            if values is not None:
                for widget in widgets:
                    page.delete_widget(widget)
                for field, value in values:
                    if field["page"] != n or not value:
                        continue
                    x, y, a, b = field["rect"]
                    rect = fitz.Rect(x, y, x + a, y + b)
                    if field["kind"] == "check":
                        if value == "1":
                            page.draw_line(rect.tl, rect.br, width=1)
                            page.draw_line(rect.bl, rect.tr, width=1)
                        continue
                    for size in range(12, 4, -1):
                        if (
                            page.insert_textbox(
                                rect, value, fontname="china-s", fontsize=size, color=(0.06, 0.17, 0.23)
                            )
                            >= 0
                        ):
                            break
                    else:
                        raise HTTPException(
                            422, "填写区域太小，请缩短内容或扩大字段位置 · " + field["label"]
                        )
                page.set_rotation(rotation)
                continue

            def add(label, x, y, a, b, **opts):
                if (
                    len(info["candidates"]) < 180
                    and min(x, y) >= 0
                    and min(a, b) >= 7
                    and x + a <= w + 0.01
                    and y + b <= h + 0.01
                ):
                    info["candidates"].append(
                        candidate(
                            "f" + str(len(info["candidates"])),
                            label,
                            page=n,
                            rect=[round(v, 2) for v in (x, y, a, b)],
                            **opts,
                        )
                    )

            for widget in widgets:
                box = widget.rect
                opts = {}
                if widget.field_type == fitz.PDF_WIDGET_TYPE_CHECKBOX:
                    opts.update(kind="check")
                elif widget.choice_values:
                    opts.update(kind="select", options=list(map(str, widget.choice_values)))
                add(
                    widget.field_label or widget.field_name or "",
                    box.x0,
                    box.y0,
                    box.width,
                    box.height,
                    **opts,
                )
            if widgets:
                continue
            words = list(page.get_text("words"))
            if ocr and not words:
                if n >= 5:
                    continue
                import pytesseract
                from PIL import Image

                pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
                im = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                try:
                    items = pytesseract.image_to_data(
                        im, lang="chi_sim+eng", timeout=12, output_type="dict"
                    )
                except Exception as exc:
                    raise HTTPException(503, "OCR 不可用，可手动标注字段") from exc
                for i, t in enumerate(items["text"]):
                    if not t.strip():
                        continue
                    x, y, a, b = (items[k][i] / 2 for k in ("left", "top", "width", "height"))
                    words.append((x, y, x + a, y + b, t, items["block_num"][i], items["line_num"][i]))
            labels = {}
            for x, y, right, bottom, t, block, line, *_ in words:
                prev = labels.get((block, line), "")
                label = (prev + t).strip()
                if t.endswith((":", "：")) or SLOT.search(t):
                    span = SLOT.search(t)
                    if span:
                        right = x + (right - x) * span.start() / max(1, len(t))
                        label = span.group(1) or prev + t[: span.start()]
                    add(label, right, y, min(140, w - right - 4), min(h - y, max(bottom - y + 4, 20)))
                    label = ""
                labels[(block, line)] = label
        if image is not None:
            raise HTTPException(404, "页码不存在")
        if values is not None:
            return doc.tobytes(garbage=3, deflate=True)
        return info


def render(ext, raw, fields, content):
    items = [(f, content[f["key"]]) for f in fields if content.get(f["key"])]
    if ext != "pdf":
        items = {f["key"]: ("☑" if v == "1" else "☐") if f["kind"] == "check" else v for f, v in items}
    return edit(ext, raw, items)
