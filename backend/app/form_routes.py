"""Published field maps, private drafts, and immutable hand-off copies."""

import hashlib
import json
import os
import re
import smtplib
import ssl
from datetime import date
from email.message import EmailMessage
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, FiniteFloat
from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, defer

from .audit import write_audit
from .database import get_db
from .form_files import edit, load, render
from .models import StudentEvidence, TemplateFile, User
from .security import require_permission
from .studio_models import Delivery, FormCopy, FormLayout

router = APIRouter(prefix="/api/forms", tags=["Online forms"])
access = Depends(require_permission("template.download"))
teachers = {"teacher", "admin", "system_admin"}
conflict = "表单已更新，请重新打开后核对"
no_cache = {"Cache-Control": "private, no-store"}


class Area(BaseModel):
    key: str = Field(pattern=r"^[a-zA-Z0-9_]{1,50}$")
    label: str = Field(min_length=1, max_length=80)
    role: Literal["teacher", "student"] = "student"
    kind: Literal["text", "check", "date", "select"] = "text"
    required: bool = False
    options: list[str] = Field(default_factory=list, max_length=60)
    page: int = Field(default=0, ge=0)
    rect: list[FiniteFloat] = Field(default_factory=list, max_length=4)


class Publish(BaseModel):
    layout: int
    digest: str
    fields: list[Area] = Field(min_length=1, max_length=180)
    reviewer: int


class Draft(BaseModel):
    layout: int
    version: int
    values: dict[str, str] = Field(max_length=180)
    records: dict[str, list[int]] = Field(default_factory=dict, max_length=180)


class Send(BaseModel):
    layout: int
    version: int
    recipient: str = Field(max_length=320)
    purpose: str = Field(min_length=1, max_length=180)
    confirmed: bool


class Review(BaseModel):
    values: dict[str, str] = Field(max_length=180)
    confirmed: bool


def manager(item, user):
    return user.role in {"admin", "system_admin"} or (
        user.role == "teacher" and item.uploader_id == user.id
    )


def audit(db, user, event, key):
    write_audit(
        db, actor=user, action="forms." + event, resource_type="online_form", resource_id=key, commit=False
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, conflict) from exc


def destinations():
    if not all(
        os.getenv(k) for k in ("FORM_SMTP_HOST", "FORM_SMTP_FROM", "FORM_SMTP_USER", "FORM_SMTP_PASSWORD")
    ):
        return []
    return [
        x.strip()
        for x in os.getenv("FORM_EMAIL_TO", "").split(",")
        if len(x) < 320 and re.fullmatch(r"[\w.+-]+@[\w.-]+\.\w+", x.strip(), re.ASCII)
    ]


def authorize(db, tid, layout, version, user, *, lock=False):
    stmt = select(FormLayout).where(FormLayout.template == tid)
    row = db.scalar(stmt.with_for_update() if lock else stmt)
    if not row or row.version != layout:
        raise HTTPException(409, conflict)
    ext, raw, digest = load(db.get(TemplateFile, tid))
    if row.digest != digest:
        raise HTTPException(409, "模板内容已更换，需要教师重新确认字段")
    draft = db.scalar(
        select(FormCopy).where(
            FormCopy.template == tid, FormCopy.layout == layout, FormCopy.owner == user.id
        )
    )
    if (draft.version if draft else 0) != version:
        raise HTTPException(409, conflict)
    return ext, raw, row, draft


def proof(db, user):
    rows = db.scalars(
        select(StudentEvidence)
        .where(StudentEvidence.user_id == user.id, StudentEvidence.verification_status == "verified")
        .order_by(StudentEvidence.id.desc())
    )
    return {
        r.id: dict(id=r.id, title=r.title, date=str(r.occurred_on or ""), notes=(r.notes or "")[:500])
        for r in rows
    }


def validate(fields, values, role, final=True):
    allowed = {f["key"]: f for f in fields if f["role"] == role}
    if values.keys() - allowed.keys():
        raise HTTPException(403, "不能更改其他角色或未发布的字段")
    for key, f in allowed.items():
        value = values.get(key, "")
        if not value.strip():
            if final and f["required"]:
                raise HTTPException(422, "请补齐必填项 · " + f["label"])
            continue
        try:
            if len(value) > 4000 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", value):
                raise ValueError()
            if f["kind"] == "date":
                date.fromisoformat(value)
            if f["kind"] == "check" and value not in {"0", "1"}:
                raise ValueError()
            if f["kind"] == "select" and value not in f["options"]:
                raise ValueError()
        except ValueError as exc:
            raise HTTPException(422, "请核对字段 · " + f["label"]) from exc


def receipt(row, user):
    return dict(
        id=row.id,
        title=row.title,
        version=row.version,
        layout=row.layout,
        status=row.status,
        recipient=row.recipient,
        purpose=row.purpose,
        created=row.created,
        updated=row.updated,
        mine=row.owner == user.id,
        assigned=row.reviewer == user.id and user.role in teachers,
        attempts=row.attempts,
    )


def visible(db, user, rid, lock=False):
    stmt = select(Delivery).where(Delivery.id == rid)
    row = db.scalar(stmt.with_for_update() if lock else stmt)
    if not row or not (row.owner == user.id or (row.reviewer == user.id and user.role in teachers)):
        raise HTTPException(404, "提交记录不存在")
    return row


def attachment(data, ext):
    return Response(
        data,
        media_type="application/octet-stream",
        headers=no_cache | {"Content-Disposition": f'attachment; filename="form.{ext}"'},
    )


def send_mail(db, user, row):
    if row.recipient not in destinations():
        raise HTTPException(403, "未授权的收件地址")
    changed = db.execute(
        update(Delivery)
        .where(Delivery.id == row.id, Delivery.status == "failed")
        .values(status="sending", attempts=Delivery.attempts + 1)
    )
    if not changed.rowcount:
        raise HTTPException(409, "此版本已在处理或完成")
    audit(db, user, "sending", row.id)
    started = False
    try:
        mail = EmailMessage()
        mail["From"] = os.environ["FORM_SMTP_FROM"]
        mail["To"] = row.recipient
        mail["Subject"] = "EnerTri · " + row.purpose
        mail["Message-ID"] = f"<{row.token}@forms.enertri.local>"
        mail.set_content(f"{row.title}\nV{row.version} · {row.purpose}")
        mail.add_attachment(
            row.artifact,
            maintype="application",
            subtype="octet-stream",
            filename=f"v{row.version}-{row.title}",
        )
        with smtplib.SMTP_SSL(
            os.environ["FORM_SMTP_HOST"],
            int(os.getenv("FORM_SMTP_PORT", "465")),
            context=ssl.create_default_context(),
            timeout=15,
        ) as server:
            server.login(os.environ["FORM_SMTP_USER"], os.environ["FORM_SMTP_PASSWORD"])
            started = True
            server.send_message(mail)
            row.status = "sent"
    except (smtplib.SMTPResponseException, smtplib.SMTPRecipientsRefused):
        if row.status != "sent":
            row.status = "failed"
    except Exception:
        if row.status != "sent":
            row.status = "unknown" if started else "failed"
    audit(db, user, row.status, row.id)
    return receipt(row, user)


@router.get("/receipts")
def receipts(db: Session = Depends(get_db), user: User = access):
    criteria = Delivery.owner == user.id
    if user.role in teachers:
        criteria = or_(criteria, Delivery.reviewer == user.id)
    rows = db.scalars(
        select(Delivery)
        .options(defer(Delivery.artifact), defer(Delivery.reviewed), defer(Delivery.payload))
        .where(criteria)
        .order_by(Delivery.id.desc())
    )
    return [receipt(r, user) for r in rows]


@router.get("/receipts/{rid}")
def details(rid: int, db: Session = Depends(get_db), user: User = access):
    row = visible(db, user, rid)
    return receipt(row, user) | json.loads(row.payload)


@router.get("/receipts/{rid}/file")
def delivered(rid: int, reviewed: bool = False, db: Session = Depends(get_db), user: User = access):
    row = visible(db, user, rid)
    if reviewed and not row.reviewed:
        raise HTTPException(404, "暂无审核文件")
    return attachment(row.reviewed if reviewed else row.artifact, json.loads(row.payload)["format"])


@router.post("/receipts/{rid}/retry")
def retry(rid: int, db: Session = Depends(get_db), user: User = access):
    row = visible(db, user, rid)
    if row.owner != user.id or row.status != "failed":
        raise HTTPException(409, "无需重复提交")
    return send_mail(db, user, row)


@router.post("/receipts/{rid}/review")
def review(rid: int, body: Review, db: Session = Depends(get_db), user: User = access):
    row = visible(db, user, rid, True)
    if not body.confirmed or row.reviewer != user.id or user.role not in teachers or row.owner == user.id:
        raise HTTPException(403, "仅指定审核人可确认")
    if row.status != "submitted" or not row.template:
        raise HTTPException(409, "已处理或模板已移除")
    data = json.loads(row.payload)
    validate(data["fields"], body.values, "teacher")
    ext, raw, digest = load(db.get(TemplateFile, row.template))
    if digest != data["digest"]:
        raise HTTPException(409, conflict)
    row.reviewed = render(ext, raw, data["fields"], data["values"] | body.values)
    row.payload = json.dumps(data | {"review": body.values}, ensure_ascii=False)
    row.status = "reviewed"
    audit(db, user, "reviewed", rid)
    return receipt(row, user)


@router.get("/{tid}")
def open_form(tid: int, ocr: bool = False, db: Session = Depends(get_db), user: User = access):
    item = db.get(TemplateFile, tid)
    ext, raw, digest = load(item)
    admin = manager(item, user)
    layout = db.get(FormLayout, tid)
    active = bool(layout and layout.digest == digest)
    if not active and not admin:
        raise HTTPException(409, "尚待教师确认填写区域")
    info = edit(ext, raw, ocr=admin and ocr)
    fields = json.loads(layout.fields) if active else info["candidates"]
    if not admin:
        info.pop("candidates", None)
    reviewers = []
    if admin:
        reviewers = [
            dict(id=u.id, name=u.display_name)
            for u in db.scalars(
                select(User).where(User.role.in_(teachers), User.is_active.is_(True)).order_by(User.id)
            )
        ]
    reviewer = db.get(User, layout.reviewer) if layout and layout.reviewer else user if admin else None
    valid = bool(reviewer and reviewer.is_active and reviewer.role in teachers)
    draft = (
        db.scalar(
            select(FormCopy).where(
                FormCopy.template == tid, FormCopy.owner == user.id, FormCopy.layout == layout.version
            )
        )
        if active
        else None
    )
    return info | dict(
        title=item.title,
        layout=layout.version if layout else 0,
        active=active,
        digest=digest,
        manage=admin,
        fields=fields,
        reviewers=reviewers,
        reviewer=reviewer.id if valid else None,
        reviewerName=reviewer.display_name if valid else "",
        emails=destinations(),
        account=dict(name=user.display_name, direction=user.research_direction or ""),
        records=list(proof(db, user).values()),
        version=draft.version if draft else 0,
        draft=json.loads(draft.content) if draft else dict(values={}, records={}, sources={}),
    )


@router.get("/{tid}/page/{page}")
def page_image(tid: int, page: int, digest: str, db: Session = Depends(get_db), user: User = access):
    ext, raw, current = load(db.get(TemplateFile, tid))
    if digest != current or ext != "pdf":
        raise HTTPException(409, conflict)
    return Response(edit(ext, raw, image=page), media_type="image/png", headers=no_cache)


@router.put("/{tid}/layout")
def publish(tid: int, body: Publish, db: Session = Depends(get_db), user: User = access):
    item = db.scalar(select(TemplateFile).where(TemplateFile.id == tid).with_for_update())
    if not item or not manager(item, user):
        raise HTTPException(403, "仅上传教师或管理员可发布")
    ext, raw, digest = load(item)
    row = db.get(FormLayout, tid)
    if digest != body.digest or body.layout != (row.version if row else 0):
        raise HTTPException(409, conflict)
    target = db.get(User, body.reviewer)
    if not target or not target.is_active or target.role not in teachers:
        raise HTTPException(422, "请选择有效的审核人")
    info = edit(ext, raw)
    allowed = {c["key"] for g in info["grids"] for r in g["rows"] for c in r if c.get("key")}
    keys = set()
    for f in body.fields:
        if (
            f.key in keys
            or not f.label.strip()
            or (
                f.kind == "select"
                and (not f.options or any(not x.strip() or len(x) > 120 for x in f.options))
            )
        ):
            raise HTTPException(422, "请检查字段名称、重复位置与下拉选项")
        keys.add(f.key)
        if ext == "pdf":
            if len(f.rect) != 4 or f.page >= len(info["pages"]):
                raise HTTPException(422, "无效的页码或区域")
            x, y, w, h = f.rect
            page = info["pages"][f.page]
            if not (
                min(x, y) >= 0
                and min(w, h) >= 7
                and x + w <= page["w"] + 0.02
                and y + h <= page["h"] + 0.02
            ):
                raise HTTPException(422, "填写区域超出页面")
        elif f.key not in allowed:
            raise HTTPException(422, "请选择可填写的空白位置")
    row = row or FormLayout(template=tid)
    row.version = body.layout + 1
    row.digest = digest
    row.reviewer = body.reviewer
    row.fields = json.dumps([x.model_dump() for x in body.fields], ensure_ascii=False)
    db.add(row)
    audit(db, user, "published", tid)
    return {"layout": row.version}


@router.put("/{tid}/draft")
def save(tid: int, body: Draft, db: Session = Depends(get_db), user: User = access):
    ext, raw, row, draft = authorize(db, tid, body.layout, body.version, user, lock=True)
    fields = json.loads(row.fields)
    validate(fields, body.values, "student", False)
    if body.records.keys() - body.values.keys():
        raise HTTPException(422, "来源字段不存在")
    records = proof(db, user)
    sources = {}
    for f in fields:
        key = f["key"]
        if not body.values.get(key):
            continue
        ids = body.records.get(key, [])
        if len(ids) > 12 or any(i not in records for i in ids):
            raise HTTPException(403, "仅可选本人已核验的科研记录")
        if ids:
            sources[key] = "本人选定记录 · " + "、".join(f"#{i} {records[i]['title']}" for i in ids)
        elif (
            f["label"] in ("姓名", "学生姓名", "申请人")
            and body.values[key] == user.display_name
            or "研究方向" in f["label"]
            and body.values[key] == user.research_direction
        ):
            sources[key] = "个人资料"
        else:
            sources[key] = "本人填写"
    content = json.dumps(
        body.model_dump(include={"values", "records"}) | {"sources": sources},
        ensure_ascii=False,
        sort_keys=True,
    )
    draft = draft or FormCopy(template=tid, owner=user.id, layout=body.layout)
    if draft.content != content:
        draft.preview = None
        draft.content = content
        draft.version = body.version + 1
        db.add(draft)
        audit(db, user, "saved", tid)
    return dict(version=draft.version, sources=sources)


@router.get("/{tid}/file")
def file(tid: int, layout: int, version: int, db: Session = Depends(get_db), user: User = access):
    ext, raw, row, draft = authorize(db, tid, layout, version, user, lock=True)
    if not draft:
        raise HTTPException(409, conflict)
    if not draft.preview:
        draft.preview = render(ext, raw, json.loads(row.fields), json.loads(draft.content)["values"])
        audit(db, user, "preview", tid)
    return attachment(draft.preview, ext)


@router.post("/{tid}/submit")
def submit(tid: int, body: Send, db: Session = Depends(get_db), user: User = access):
    ext, raw, row, draft = authorize(db, tid, body.layout, body.version, user, lock=True)
    if not draft or not body.confirmed or not body.purpose.strip():
        raise HTTPException(422, "请核对附件、用途与收件人")
    target = db.get(User, row.reviewer) if row.reviewer else None
    internal = body.recipient == f"user:{row.reviewer}"
    if internal:
        if not target or target.id == user.id or target.role not in teachers or not target.is_active:
            raise HTTPException(403, "审核人不可用或不能自审")
    elif body.recipient not in destinations():
        raise HTTPException(403, "收件地址未获授权")
    data = json.loads(draft.content)
    fields = json.loads(row.fields)
    validate(fields, data["values"], "student")
    token = hashlib.sha256(
        f"{tid}:{user.id}:{body.layout}:{body.version}:{body.recipient}".encode()
    ).hexdigest()
    existing = db.scalar(select(Delivery).where(Delivery.token == token))
    if existing:
        if existing.purpose != body.purpose:
            raise HTTPException(409, "该版本已提交，请核对原回执")
        return receipt(existing, user)
    if not draft.preview:
        raise HTTPException(409, "请先预览当前版本")
    artifact = draft.preview
    data.pop("records", None)
    data.update(fields=fields, format=ext, digest=row.digest, sender=user.display_name)
    delivery = Delivery(
        owner=user.id,
        template=tid,
        layout=body.layout,
        version=body.version,
        artifact=artifact,
        title=db.get(TemplateFile, tid).file.original_name,
        token=token,
        reviewer=target.id if internal else None,
        payload=json.dumps(data, ensure_ascii=False),
        recipient=target.display_name if internal else body.recipient,
        purpose=body.purpose,
        status="submitted" if internal else "failed",
        attempts=1 if internal else 0,
    )
    db.add(delivery)
    audit(db, user, "submitted" if internal else "queued", tid)
    return receipt(delivery, user) if internal else send_mail(db, user, delivery)
