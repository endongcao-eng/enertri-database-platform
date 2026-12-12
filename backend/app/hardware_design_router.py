from __future__ import annotations

import json
from io import BytesIO
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from pydantic import BaseModel, Field, HttpUrl, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .ai_service import AIResponseError, AIUnavailableError, ai_service
from .audit import write_audit
from .database import get_db
from .models import HardwareDesign, User
from .permissions import has_permission
from .security import current_user


router = APIRouter(prefix="/api/hardware-designs", tags=["Hardware Design"])


class Part(BaseModel):
    id: str = Field(pattern=r"^[a-zA-Z][a-zA-Z0-9_-]{0,31}$")
    name: str = Field(min_length=1, max_length=100)
    specification: str = Field(default="", max_length=240)
    quantity: int = Field(default=1, ge=1, le=99)
    unit_cost: float | None = Field(default=None, ge=0, le=1000000)
    supplier_url: HttpUrl | None = None
    note: str = Field(default="", max_length=240)


class Connection(BaseModel):
    from_id: str
    from_pin: str = Field(min_length=1, max_length=60)
    to_id: str
    to_pin: str = Field(min_length=1, max_length=60)
    signal: str = Field(default="", max_length=80)


class DesignContent(BaseModel):
    summary: str = Field(min_length=1, max_length=2000)
    parts: list[Part] = Field(min_length=1, max_length=20)
    connections: list[Connection] = Field(default_factory=list, max_length=60)
    steps: list[str] = Field(default_factory=list, max_length=25)
    checks: list[str] = Field(default_factory=list, max_length=25)
    assumptions: list[str] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def validate_links(self):
        ids = [part.id for part in self.parts]
        if len(set(ids)) != len(ids):
            raise ValueError("器件 ID 不能重复")
        if any(connection.from_id not in ids or connection.to_id not in ids for connection in self.connections):
            raise ValueError("接线端点必须对应器件清单中的 ID")
        for item in self.steps + self.checks + self.assumptions:
            if not item.strip() or len(item) > 500:
                raise ValueError("步骤与核查项需为 1–500 字")
        return self


class GenerateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    requirement: str = Field(min_length=8, max_length=2000)
    profile: Literal["environment", "basic"] = "environment"
    use_ai: bool = False
    allow_external_ai: bool = False


class UpdateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    requirement: str = Field(min_length=8, max_length=2000)
    revision: int = Field(ge=1)
    design: DesignContent


def template_design(profile: str, requirement: str) -> DesignContent:
    parts = [
        Part(id="controller", name="ESP32 开发板", specification="3.3 V GPIO，USB 供电；具体型号待确认", note="确认板载稳压器、引脚定义与电源范围"),
        Part(id="usb_supply", name="USB 电源与数据线", specification="符合开发板规格的 5 V USB 电源", note="仅为开发板供电，不连接动力系统"),
    ]
    connections = [Connection(from_id="usb_supply", from_pin="USB 5 V / GND", to_id="controller", to_pin="USB 接口", signal="供电")]
    if profile == "environment":
        parts.append(Part(id="ambient_sensor", name="BME280 环境传感器模块", specification="选用支持 3.3 V 的 I²C 模块", note="测量环境温度、湿度与气压；不能测量氢气浓度"))
        connections.extend([
            Connection(from_id="controller", from_pin="3V3", to_id="ambient_sensor", to_pin="VCC", signal="3.3 V"),
            Connection(from_id="controller", from_pin="GND", to_id="ambient_sensor", to_pin="GND", signal="地"),
            Connection(from_id="controller", from_pin="GPIO21", to_id="ambient_sensor", to_pin="SDA", signal="I²C 数据"),
            Connection(from_id="controller", from_pin="GPIO22", to_id="ambient_sensor", to_pin="SCL", signal="I²C 时钟"),
        ])
    return DesignContent(
        summary="实验室低压环境监测原型草稿" if profile == "environment" else "实验室低压控制器原型草稿",
        parts=parts,
        connections=connections,
        steps=["核对实际器件型号、引脚图和电气参数。", "断电接线并测量供电电压，再连接 USB。", "运行简单采样程序，记录传感器读数并与参考仪器对比。"] if profile == "environment" else ["核对实际开发板与 USB 电源规格。", "先用独立 USB 电源验证开发板，再按研究需求增加器件。"],
        checks=["确认 3.3 V 逻辑电平与模块供电兼容。", "核对接线、共地、额定电流和短路防护。", "实物连接和测量需由具备相应经验的人员复核。"],
        assumptions=["此模板只覆盖实验室低压电子原型，不包含动力供电、燃料系统或飞行控制。", "需求原文：" + requirement[:350], "零件价格和供应商未核实，需手工填写。"],
    )


def output(row: HardwareDesign) -> dict:
    return {
        "id": row.id, "title": row.title, "requirement": row.requirement,
        "source": row.source, "revision": row.revision,
        "design": json.loads(row.design_json),
        "created_at": row.created_at, "updated_at": row.updated_at,
    }


def own_design(db: Session, design_id: int, actor: User, *, lock: bool = False) -> HardwareDesign:
    statement = select(HardwareDesign).where(HardwareDesign.id == design_id, HardwareDesign.user_id == actor.id)
    row = db.scalar(statement.with_for_update() if lock else statement)
    if not row:
        raise HTTPException(404, "方案不存在")
    return row


@router.get("")
def list_designs(limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0), db: Session = Depends(get_db), actor: User = Depends(current_user)):
    rows = db.scalars(select(HardwareDesign).where(HardwareDesign.user_id == actor.id).order_by(HardwareDesign.id.desc()).offset(offset).limit(limit)).all()
    return [output(row) for row in rows]


@router.post("", status_code=201)
def generate_design(payload: GenerateRequest, request: Request, db: Session = Depends(get_db), actor: User = Depends(current_user)):
    title, requirement = payload.title.strip(), payload.requirement.strip()
    if not title or len(requirement) < 8:
        raise HTTPException(422, "请填写项目名称和至少 8 字的需求")
    if payload.use_ai:
        if not payload.allow_external_ai or not has_permission(actor.role, "ai.external"):
            raise HTTPException(403, "AI 生成须明确同意外部处理，且当前账户需具有 AI 权限")
        prompt = json.dumps({"title": title, "requirement": requirement, "profile": payload.profile}, ensure_ascii=False)
        instructions = ("生成低压科研电子原型方案，仅返回 JSON 对象：summary, parts, connections, steps, checks, assumptions。"
                        "parts 每项须有 id、name、specification、quantity、unit_cost、supplier_url、note，id 是英文字母开头的短标识；"
                        "connections 每项须有 from_id、from_pin、to_id、to_pin、signal，端点须引用 parts.id。"
                        "价格及采购链接未经核实必须为 null。不要设计高压、氢气管路、动力系统或飞控接线；"
                        "无法满足的要求写入 assumptions。所有输出只是待人工核对的草稿。")
        try:
            design = DesignContent.model_validate(ai_service.generate_json(prompt, user_id=actor.id, instructions=instructions))
        except (AIUnavailableError, AIResponseError) as exc:
            raise HTTPException(503, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(502, "AI 方案结构不完整，请重试或改用模板生成") from exc
        source = "ai"
    else:
        design = template_design(payload.profile, requirement)
        source = "template"
    row = HardwareDesign(user_id=actor.id, title=title, requirement=requirement, source=source, design_json=design.model_dump_json())
    db.add(row)
    db.flush()
    write_audit(db, action="hardware_design.created", resource_type="hardware_design", resource_id=row.id, actor=actor, details={"source": source}, ip_address=request.client.host if request.client else None, commit=False)
    db.commit()
    db.refresh(row)
    return output(row)


@router.get("/{design_id}")
def get_design(design_id: int, db: Session = Depends(get_db), actor: User = Depends(current_user)):
    return output(own_design(db, design_id, actor))


@router.get("/{design_id}/export.xlsx")
def export_design(design_id: int, db: Session = Depends(get_db), actor: User = Depends(current_user)):
    row = own_design(db, design_id, actor)
    design = json.loads(row.design_json)
    book = Workbook()
    intro = book.active
    intro.title = "方案"

    def safe(value):
        if isinstance(value, str) and value.startswith(("=", "+", "-", "@")):
            return "'" + value
        return value

    intro.append(["项目名称", safe(row.title)])
    intro.append(["需求", safe(row.requirement)])
    intro.append(["摘要", safe(design["summary"])])
    intro.append(["状态", "待人工核对；价格、引脚与规格均需验证"])
    for field, label in (("steps", "组装步骤"), ("checks", "核查清单"), ("assumptions", "范围与假设")):
        intro.append([label])
        for item in design.get(field, []):
            intro.append([safe(item)])
    parts_sheet = book.create_sheet("器件清单")
    parts_sheet.append(["ID", "器件", "规格", "数量", "参考单价", "小计", "供应商网址", "备注"])
    for part in design["parts"]:
        cost = part.get("unit_cost")
        parts_sheet.append([safe(part.get("id")), safe(part.get("name")), safe(part.get("specification")), part.get("quantity"), cost, round(cost * part["quantity"], 2) if cost is not None else None, safe(part.get("supplier_url")), safe(part.get("note"))])
    wire_sheet = book.create_sheet("接线关系")
    wire_sheet.append(["起点器件", "起点引脚", "终点器件", "终点引脚", "信号"])
    for edge in design.get("connections", []):
        wire_sheet.append([safe(edge.get(key)) for key in ("from_id", "from_pin", "to_id", "to_pin", "signal")])
    for sheet in book:
        sheet.freeze_panes = "A2"
        sheet.column_dimensions["A"].width = 23
        sheet.column_dimensions["B"].width = 42
        sheet.column_dimensions["C"].width = 35
    stream = BytesIO()
    book.save(stream)
    stream.seek(0)
    return StreamingResponse(stream, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="enertri-hardware-{row.id}.xlsx"'})


@router.put("/{design_id}")
def update_design(design_id: int, payload: UpdateRequest, request: Request, db: Session = Depends(get_db), actor: User = Depends(current_user)):
    row = own_design(db, design_id, actor, lock=True)
    if row.revision != payload.revision:
        raise HTTPException(409, "方案已在其他页面更新，请重新加载后再编辑")
    if not payload.title.strip() or len(payload.requirement.strip()) < 8:
        raise HTTPException(422, "请填写项目名称和需求")
    row.title = payload.title.strip()
    row.requirement = payload.requirement.strip()
    row.design_json = payload.design.model_dump_json()
    row.revision += 1
    write_audit(db, action="hardware_design.updated", resource_type="hardware_design", resource_id=row.id, actor=actor, details={"revision": row.revision}, ip_address=request.client.host if request.client else None, commit=False)
    db.commit()
    db.refresh(row)
    return output(row)


@router.delete("/{design_id}", status_code=204)
def delete_design(design_id: int, request: Request, db: Session = Depends(get_db), actor: User = Depends(current_user)):
    row = own_design(db, design_id, actor, lock=True)
    db.delete(row)
    write_audit(db, action="hardware_design.deleted", resource_type="hardware_design", resource_id=design_id, actor=actor, ip_address=request.client.host if request.client else None, commit=False)
    db.commit()
