from __future__ import annotations

import json
import re
from collections import Counter
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .ai_service import AIResponseError, AIUnavailableError, ai_service
from .models import Term
from .utils import normalize_term_name


class TermMaintainerScanRequest(BaseModel):
    status: str = Field(default="all", pattern="^(draft|submitted|approved|all)$")
    category_id: int | None = None
    query: str | None = Field(default=None, max_length=120)
    limit: int = Field(default=5000, ge=1, le=5000)
    use_ai: bool = False


def _has_cyrillic(value: str) -> bool:
    return bool(re.search(r"[А-Яа-яЁё]", value))


def _has_latin(value: str) -> bool:
    return bool(re.search(r"[A-Za-z]", value))


def _rule_findings(term: Term, zh_counts: Counter[str], en_counts: Counter[str]) -> list[dict[str, str]]:
    findings: list[dict[str, str]] = []
    if not term.category_id:
        findings.append({"code": "missing_category", "severity": "high", "message": "未归属任何分类"})
    if not term.definition_zh_academic or len(term.definition_zh_academic.strip()) < 12:
        findings.append({"code": "short_academic_definition", "severity": "medium", "message": "学术版术语解释为空或过短"})
    if not term.en.strip() or not _has_latin(term.en):
        findings.append({"code": "english_name", "severity": "medium", "message": "英文术语为空，或不包含拉丁字母"})
    if term.ru and not _has_cyrillic(term.ru):
        findings.append({"code": "russian_name", "severity": "medium", "message": "俄文术语已填写，但未检测到西里尔字母"})
    if term.definition_ru and not _has_cyrillic(term.definition_ru):
        findings.append({"code": "russian_definition", "severity": "medium", "message": "俄语解释已填写，但未检测到西里尔字母"})
    if len(term.keywords) < 2:
        findings.append({"code": "few_keywords", "severity": "low", "message": "关键词少于 2 个，可能影响检索"})
    zh_key = normalize_term_name(term.zh)
    en_key = normalize_term_name(term.en)
    if zh_counts[zh_key] > 1:
        findings.append({"code": "duplicate_chinese", "severity": "high", "message": "中文术语存在重复记录"})
    if en_counts[en_key] > 1:
        findings.append({"code": "duplicate_english", "severity": "medium", "message": "英文术语存在重复记录"})
    return findings


def scan_terms(db: Session, request: TermMaintainerScanRequest, *, user_id: int) -> dict[str, Any]:
    stmt = select(Term).options(selectinload(Term.category), selectinload(Term.keywords)).order_by(Term.id.desc()).limit(request.limit)
    if request.category_id:
        stmt = stmt.where(Term.category_id == request.category_id)
    if request.status != "all":
        stmt = stmt.where(Term.review_status == request.status)
    if request.query:
        like = f"%{request.query.strip()}%"
        stmt = stmt.where(Term.zh.like(like) | Term.en.like(like) | Term.ru.like(like))
    terms = db.scalars(stmt).unique().all()
    zh_counts = Counter(normalize_term_name(term.zh) for term in terms)
    en_counts = Counter(normalize_term_name(term.en) for term in terms)
    items: list[dict[str, Any]] = []
    for term in terms:
        findings = _rule_findings(term, zh_counts, en_counts)
        if findings:
            items.append({
                "term_id": term.id,
                "zh": term.zh,
                "en": term.en,
                "ru": term.ru or "",
                "category": term.category.name_zh if term.category else "",
                "review_status": term.review_status,
                "findings": findings,
            })

    ai_review: dict[str, Any] = {"requested": bool(request.use_ai), "available": ai_service.available, "items": []}
    if request.use_ai and items:
        sample = items[:40]
        prompt = (
            "你是能源动力三语术语库维护员。只检查以下术语，不要擅自修改数据。"
            "请识别中文、英文、俄文名称与解释之间的明显不一致、翻译栏位混淆、定义不完整和分类风险。"
            "只返回 JSON：{\"items\":[{\"term_id\":1,\"severity\":\"high|medium|low\",\"message\":\"中文建议\",\"suggested_action\":\"中文操作建议\"}]}。"
            "没有额外问题时 items 返回空数组。数据如下：\n" + json.dumps(sample, ensure_ascii=False)
        )
        try:
            result = ai_service.generate_json(prompt, user_id=user_id, instructions="只输出合法 JSON，不要 Markdown，不要修改原始术语。")
            ai_review["items"] = result.get("items", []) if isinstance(result, dict) else []
        except (AIUnavailableError, AIResponseError) as exc:
            ai_review["message"] = str(exc)
        except Exception as exc:  # The rule scan remains available if the provider fails.
            ai_review["message"] = f"AI 检查失败：{exc}"

    severity_counts = Counter(finding["severity"] for item in items for finding in item["findings"])
    return {
        "mode": "read_only_scan",
        "scanned": len(terms),
        "issue_terms": len(items),
        "issue_count": sum(len(item["findings"]) for item in items),
        "severity_counts": dict(severity_counts),
        "items": items,
        "ai_review": ai_review,
        "message": "检查只生成建议，不会自动修改、审核或删除术语。",
    }
