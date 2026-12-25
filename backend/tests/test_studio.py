import os
import tempfile
import time
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

import fitz
from docx import Document
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import select

TEST_DIR = tempfile.TemporaryDirectory(prefix="enertri_studio_")
ROOT = Path(TEST_DIR.name)
os.environ.update(
    {
        "DATABASE_URL": f"sqlite:///{ROOT / 'test.db'}",
        "MEDIA_DIR": str(ROOT / "media"),
        "ARTIFACT_DIR": str(ROOT / "media" / "artifacts"),
        "WORKSPACE_DIR": str(ROOT / "media" / "workspace"),
        "FILE_STORE_DIR": str(ROOT / "media" / "files"),
        "SECRET_KEY": "isolated-studio-tests-only-no-production-data",
        "OPENAI_API_KEY": "",
        "FORM_EMAIL_TO": "",
        "APP_BOOTSTRAP_ON_STARTUP": "true",
        "TASK_EXECUTION_MODE": "inline",
    }
)
from alembic.script import ScriptDirectory
from app.database import SessionLocal
from app.main import app
from app.migration_bootstrap import HEAD_REVISION, alembic_config, current_revision
from app.models import KnowledgeDocument, KnowledgePage, User
from app.security import hash_password


def paper(i):
    doc = fitz.open()
    p = doc.new_page()
    p.insert_text((50, 70), f"Reconstruction of temperature fields / Study {i}")
    p.insert_text(
        (50, 105),
        f"At 300 K with {i + 10} sensors, the reconstruction error was {i + 2}.4% under steady flow.",
    )
    p.insert_text(
        (50, 130),
        "We compared sparse layouts at constant inlet speed. Generalization to new conditions was not tested.",
    )
    return doc.tobytes()


def template(ext):
    out = BytesIO()
    if ext == "pdf":
        file = fitz.open()
        page = file.new_page()
        for i, label in enumerate(["Name", "Advisor"]):
            w = fitz.Widget()
            w.field_type = fitz.PDF_WIDGET_TYPE_TEXT
            w.field_name = label
            w.rect = fitz.Rect(160, 90 + i * 60, 400, 122 + i * 60)
            page.insert_text((50, 110 + i * 60), label)
            page.add_widget(w)
        return file.tobytes()
    if ext == "docx":
        file = Document()
        file.add_heading("博士生年度考核表", 0)
        t = file.add_table(rows=5, cols=4)
        t.style = "Table Grid"
        for r, label in enumerate(["姓名", "研究方向", "阶段进展", "下一阶段计划", "导师评语"]):
            t.cell(r, 0).text = label
            if r:
                t.cell(r, 1).merge(t.cell(r, 3))
        t.cell(0, 2).text = "学号"
        file.add_paragraph("填表日期：________")
    else:
        file = Workbook()
        sheet = file.active
        sheet.append(["姓名", "{{姓名}}", "=2+3"])
        sheet.append(["导师评语", "{{导师评语}}"])
        sheet.merge_cells("B2:C2")
        sheet.row_dimensions[3].hidden = True
        sheet.print_area = "A1:C3"
        file.create_sheet("备份").sheet_state = "hidden"
    file.save(out)
    return out.getvalue()


class Studio(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app).__enter__()
        with SessionLocal() as db:
            for username, role, name in [
                ("studio_tutor", "teacher", "林老师"),
                ("studio_other", "learning_user", "第二名同学"),
            ]:
                db.add(
                    User(
                        username=username,
                        role=role,
                        display_name=name,
                        password_hash=hash_password("test-login-33"),
                    )
                )
            db.commit()

        def auth(name, pw="test-login-33"):
            r = cls.client.post("/api/auth/login", json={"username": name, "password": pw}).json()
            return {"Authorization": "Bearer " + r["access_token"]}

        cls.a = auth("student", "123456")
        cls.b = auth("studio_other")
        cls.t = auth("studio_tutor")

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)
        TEST_DIR.cleanup()

    def request(self, path, method="GET", user=None, code=200, **kw):
        r = self.client.request(method, "/api" + path, headers=user or self.a, **kw)
        self.assertEqual(code, r.status_code, r.content[:500])
        return r.json() if "json" in r.headers.get("content-type", "") else r.content

    def upload_papers(self):
        ids = []
        for i in range(1, 7):
            d = self.request(
                "/knowledge/documents/upload",
                "POST",
                code=202,
                files={"file": (f"稀疏测点与温度场重建 · 研究 {i}.pdf", paper(i), "application/pdf")},
            )
            ids.append(d["document_id"])
        for _ in range(100):
            if (
                len(
                    [
                        d
                        for d in self.request("/knowledge/documents")
                        if d["id"] in ids and d["status"] == "ready"
                    ]
                )
                == 6
            ):
                return ids
            time.sleep(0.1)
        self.fail(str(self.request("/knowledge/documents"))[:400])

    def test_writing(self):
        ids = self.upload_papers()
        args = dict(
            documents=ids[:5], title="稀疏观测下的温度场重建", instructions="reconstruction error at 300 K"
        )
        self.request("/writing", "POST", self.b, 404, json=args)
        d = self.request("/writing", "POST", json=args)
        key = "/writing/" + d["project"]
        self.request(key, user=self.b, code=404)

        def change(act, **kwargs):
            return self.request(
                key, "POST", json=dict(version=d["version"], sections=d["sections"], action=act, **kwargs)
            )

        d = change("approve")
        d = change("generate", index=0)
        s = d["sections"][0]
        self.assertEqual(len(s["evidence"]), 5)
        for i in range(1, 4):
            e = next(x for x in s["evidence"] if x["n"] == i)
            self.assertEqual(e["page"], 1)
            self.assertIn(f"{i + 2}.4%", e["quote"])
        self.assertNotIn("8.4%", s["text"])
        self.request(
            key,
            "POST",
            code=422,
            json=dict(
                action="save", version=d["version"], sections=[s | {"text": "[6]"}] + d["sections"][1:]
            ),
        )
        s["text"] += "\n导致增长 99% [1]。"
        d = change("save")
        self.assertIn("因果表述待核对", d["sections"][0]["warnings"])
        for ext in ["pdf", "docx", "tex"]:
            file = self.request(key + f"/export/{ext}?version=" + str(d["version"]))
            self.assertGreater(len(file), 300)
            if ext == "pdf":
                self.assertIn("重建", fitz.open(stream=file, filetype="pdf")[0].get_text().replace(" ", ""))
        d = self.request(
            "/writing",
            "POST",
            json=args | dict(documents=ids[1:], project=d["project"], version=d["version"]),
        )
        self.assertNotIn(ids[0], d["documents"])
        self.assertFalse(d["sections"][0]["evidence"])
        d = change("restore", restore=3)
        self.assertEqual(d["documents"], ids[:5])
        with SessionLocal() as db:
            db.scalar(select(KnowledgePage).where(KnowledgePage.document_id == ids[0])).text = "changed"
            db.commit()
        self.assertTrue(self.request(key)["stale"])
        self.request(key + f"/export/docx?version={d['version']}", code=409)
        self.request("/knowledge/documents/" + str(ids[0]), "DELETE")
        self.assertTrue(self.request(key)["stale"])
        d = self.request("/writing", "POST", json=args | dict(documents=ids[1:], genre="实验论文"))
        key = "/writing/" + d["project"]
        d = change("approve")
        d = change("generate", index=2)
        self.assertIn("待填", d["sections"][2]["text"])
        d = change("generate", index=2, filename="record.csv", confirmed=True, experiment="T,300K")
        self.assertEqual(d["sections"][2]["text"], "T,300K")

    def publish(self, ext):
        file = template(ext)
        tpl = self.request(
            "/templates",
            "POST",
            self.t,
            files={"file": ("年度考核表." + ext, file)},
            data={"category": {"docx": "word", "xlsx": "excel", "pdf": "pdf"}[ext]},
        )
        key = f"/forms/{tpl['id']}"
        d = self.request(key, user=self.t)
        fields = d["fields"]
        self.assertGreaterEqual(len(fields), 2)
        next(f for f in fields if f["label"] in ("Name", "姓名"))["required"] = True
        fields[-1]["role"] = "teacher"
        body = dict(fields=fields, layout=0, digest=d["digest"], reviewer=d["reviewer"])
        self.request(key + "/layout", "PUT", self.a, 403, json=body)
        self.request(key + "/layout", "PUT", self.t, json=body)
        self.request(key + "/layout", "PUT", self.t, 409, json=body)
        return key, file, fields

    def test_migrations(self):
        self.assertEqual(current_revision(), HEAD_REVISION)
        self.assertTrue(
            all(
                len(x.revision) <= 32
                for x in ScriptDirectory.from_config(alembic_config()).walk_revisions()
            )
        )

    def test_writing_ai_consent(self):
        from functools import lru_cache

        from app.ai_service import ai_service
        from app.controls import reserve_ai
        from app.models import WorkspaceFile
        from fastapi import HTTPException

        sample = lru_cache(maxsize=4)(paper)

        def upload(i, allowed, conf="internal"):
            doc = self.request(
                "/knowledge/documents/upload",
                "POST",
                code=202,
                data=dict(allow_external_ai=allowed, confidentiality=conf),
                files={"file": (f"sample-{i}.pdf", sample(i), "application/pdf")},
            )
            for _ in range(100):
                with SessionLocal() as db:
                    row = db.get(KnowledgeDocument, doc["document_id"])
                    if row.status == "ready":
                        f = db.get(WorkspaceFile, row.file_id)
                        self.assertFalse(f.external_ai_allowed)
                        return row.id, row.owner_user_id, f.writing_ai_allowed
                time.sleep(0.1)
            self.fail("paper not ready")

        with (
            patch.dict(
                os.environ,
                dict(
                    STUDENT_WRITING_AI_ENABLED="true",
                    AI_BUDGET_ENABLED="true",
                    AI_BUDGET_MODEL=ai_service.model,
                    AI_INPUT_USD_PER_MILLION="1",
                    AI_OUTPUT_USD_PER_MILLION="1",
                ),
            ),
            patch.object(ai_service, "api_key", "mock"),
            patch.object(ai_service, "_unmetered_generate_text") as model,
        ):
            private, _, can_send = upload(34, False)
            self.assertFalse(can_send)
            restricted, _, can_send = upload(35, True, "confidential")
            self.assertFalse(can_send)
            approved, uid, can_send = upload(36, True)
            self.assertTrue(can_send)
            with self.assertRaises(HTTPException):
                reserve_ai(uid)
            args = dict(title="Reconstruction", ai=True)
            for num in (private, restricted):
                self.request("/writing", "POST", code=403, json=args | dict(documents=[num]))
            model.assert_not_called()
            model.return_value = ("背景\n研究方法\n结论", {})
            d = self.request("/writing", "POST", json=args | dict(documents=[approved]))
            path = "/writing/" + d["project"]
            body = dict(action="approve", version=1, sections=d["sections"])
            self.request(path, "POST", json=body)
            model.return_value = ("不成立的引用 [7]。", {})
            body.update(action="generate", version=2, ai=True)
            self.request(path, "POST", code=502, json=body)
            model.return_value = ("重建误差为 38.4% [1]。", {})
            result = self.request(path, "POST", json=body)
            self.assertEqual(result["sections"][0]["mode"], "AI 初稿")
            self.assertNotIn("36.4%", model.call_args.args[0])
            self.assertIn("38.4%", model.call_args.args[0])
            self.assertEqual(model.call_count, 3)
            self.assertFalse(upload(36, False)[2])
            self.request(path, "POST", code=403, json=body | dict(version=3))

    def test_forms(self):
        for ext in ("docx", "xlsx", "pdf"):
            with self.subTest(ext=ext):
                path, raw, fields = self.publish(ext)
                student = next(f["key"] for f in fields if f["label"] in ("Name", "姓名"))
                teacher = fields[-1]["key"]
                args = dict(layout=1, version=0, values={student: "林小雨"})
                self.request(path + "/draft", "PUT", code=403, json=args | dict(values={teacher: "通过"}))
                self.request(
                    path + "/draft", "PUT", code=403, json=args | dict(records={student: [999999]})
                )
                self.request(path + "/draft", "PUT", json=args)
                self.request(path + "/draft", "PUT", code=409, json=args)
                self.assertEqual(self.request(path, user=self.b)["draft"]["values"], {})
                self.request(
                    path + "/draft", "PUT", self.b, json=args | dict(values={student: "另一位学生"})
                )
                self.assertEqual(self.request(path)["draft"]["values"][student], "林小雨")
                content = self.request(path + "/file?layout=1&version=1")
                if ext == "docx":
                    self.assertEqual(Document(BytesIO(content)).tables[0].cell(0, 1).text, "林小雨")
                elif ext == "xlsx":
                    book = load_workbook(BytesIO(content))
                    self.assertEqual(book.active["B1"].value, "林小雨")
                    self.assertEqual(book.active["C1"].value, "=2+3")
                    self.assertTrue(book.active.row_dimensions[3].hidden)
                    self.assertEqual(book["备份"].sheet_state, "hidden")
                    self.assertIn("$A$1:$C$3", book.active.print_area)
                    self.assertIn("B2:C2", str(book.active.merged_cells))
                else:
                    self.assertIn("林小雨", fitz.open(stream=content, filetype="pdf")[0].get_text())
                    self.assertTrue(
                        self.request(path + "/page/0?digest=" + self.request(path)["digest"]).startswith(
                            b"\x89PNG"
                        )
                    )
                body = dict(
                    layout=1,
                    version=1,
                    recipient="user:" + str(self.request(path)["reviewer"]),
                    purpose="年度考核",
                    confirmed=True,
                )
                submit = path + "/submit"
                self.request(submit, "POST", code=422, json=body | dict(confirmed=False))
                r = self.request(submit, "POST", json=body)
                self.assertEqual(r["id"], self.request(submit, "POST", json=body)["id"])
                key = "/forms/receipts/" + str(r["id"])
                self.request(key, user=self.b, code=404)
                original = self.request(key + "/file")
                self.assertEqual(content, original)
                review = dict(values={teacher: "同意"}, confirmed=True)
                self.request(key + "/review", "POST", code=403, json=review)
                self.request(key + "/review", "POST", self.t, json=review)
                self.assertEqual(original, self.request(key + "/file"))
                self.assertNotEqual(original, self.request(key + "/file?reviewed=true"))
                self.assertEqual(self.request(path.replace("/forms", "/templates") + "/download"), raw)
                if ext == "docx":
                    body["recipient"] = "test@example.invalid"
                    self.request(submit, "POST", code=403, json=body)
                    with (
                        patch.dict(
                            os.environ,
                            dict(
                                FORM_SMTP_HOST="mock",
                                FORM_SMTP_USER="test",
                                FORM_SMTP_PASSWORD="test",
                                FORM_SMTP_FROM="sender@example.invalid",
                                FORM_EMAIL_TO=body["recipient"],
                            ),
                        ),
                        patch("app.form_routes.smtplib.SMTP_SSL") as smtp,
                    ):
                        smtp.side_effect = OSError("offline")
                        error = self.request(submit, "POST", json=body)
                        self.assertEqual(error["status"], "failed")
                        smtp.side_effect = None
                        retry = f"/forms/receipts/{error['id']}/retry"
                        self.assertEqual(self.request(retry, "POST", json={})["status"], "sent")
                        self.request(retry, "POST", code=409, json={})
                        smtp.return_value.__enter__.return_value.send_message.assert_called_once()
