from __future__ import annotations

import os
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch


TEST_DIR = tempfile.TemporaryDirectory(prefix="enertri_hardware_")
ROOT = Path(TEST_DIR.name)
os.environ.update({
    "DATABASE_URL": f"sqlite:///{ROOT / 'test.db'}",
    "MEDIA_DIR": str(ROOT / "media"),
    "ARTIFACT_DIR": str(ROOT / "media" / "artifacts"),
    "WORKSPACE_DIR": str(ROOT / "media" / "workspace"),
    "FILE_STORE_DIR": str(ROOT / "media" / "files"),
    "SECRET_KEY": "test-hardware-design",
    "OPENAI_API_KEY": "",
    "APP_BOOTSTRAP_ON_STARTUP": "true",
    "TASK_EXECUTION_MODE": "inline",
})

from fastapi.testclient import TestClient  # noqa: E402
from openpyxl import load_workbook  # noqa: E402

from app.main import app  # noqa: E402
from app.migration_bootstrap import HEAD_REVISION, current_revision  # noqa: E402
from app.hardware_design_router import template_design  # noqa: E402


class HardwareDesignTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ctx = TestClient(app)
        cls.client = cls.ctx.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.ctx.__exit__(None, None, None)
        TEST_DIR.cleanup()

    def auth(self, username, password):
        response = self.client.post("/api/auth/login", json={"username": username, "password": password})
        self.assertEqual(response.status_code, 200, response.text)
        return {"Authorization": "Bearer " + response.json()["access_token"]}

    def test_generation_edit_export_ownership_and_migration(self):
        self.assertLessEqual(len(HEAD_REVISION), 32)
        self.assertEqual(current_revision(), HEAD_REVISION)
        student = self.auth("student", "123456")
        admin = self.auth("admin", "admin123")
        endpoint = "/api/hardware-designs"
        self.assertEqual(self.client.get(endpoint).status_code, 401)
        payload = {"title": "无人机环境监测节点", "requirement": "采集实验室环境的温度湿度和气压并记录数据。", "profile": "environment"}
        created = self.client.post(endpoint, json=payload, headers=student)
        self.assertEqual(created.status_code, 201, created.text)
        row = created.json()
        self.assertEqual(row["revision"], 1)
        self.assertEqual(row["source"], "template")
        self.assertEqual(len(row["design"]["parts"]), 3)
        self.assertEqual(len(row["design"]["connections"]), 5)
        self.assertEqual(self.client.get(f"{endpoint}/{row['id']}", headers=admin).status_code, 404)
        self.assertEqual(self.client.get(f"{endpoint}/{row['id']}/export.xlsx", headers=admin).status_code, 404)
        self.assertEqual(self.client.get(endpoint, headers=admin).json(), [])

        update = {"title": row["title"], "requirement": row["requirement"], "revision": 1, "design": row["design"]}
        update["design"]["parts"][0]["unit_cost"] = 32.5
        update["design"]["steps"].append("记录测量结果")
        changed = self.client.put(f"{endpoint}/{row['id']}", json=update, headers=student)
        self.assertEqual(changed.status_code, 200, changed.text)
        self.assertEqual(changed.json()["revision"], 2)
        self.assertEqual(self.client.put(f"{endpoint}/{row['id']}", json=update, headers=student).status_code, 409)

        invalid = {**update, "revision": 2, "design": {**update["design"], "connections": [{"from_id": "missing", "to_id": "controller", "from_pin": "X", "to_pin": "GND"}]}}
        self.assertEqual(self.client.put(f"{endpoint}/{row['id']}", json=invalid, headers=student).status_code, 422)
        workbook_response = self.client.get(f"{endpoint}/{row['id']}/export.xlsx", headers=student)
        self.assertEqual(workbook_response.status_code, 200)
        workbook = load_workbook(BytesIO(workbook_response.content))
        self.assertEqual(workbook.sheetnames, ["方案", "器件清单", "接线关系"])
        self.assertEqual(workbook["器件清单"]["E2"].value, 32.5)
        self.assertEqual(workbook["接线关系"].max_row, 6)

        ai = {**payload, "use_ai": True, "allow_external_ai": True}
        self.assertEqual(self.client.post(endpoint, json=ai, headers=student).status_code, 403)
        self.assertEqual(self.client.post(endpoint, json=ai, headers=admin).status_code, 503)
        with patch("app.hardware_design_router.ai_service.generate_json", return_value=template_design("basic", payload["requirement"]).model_dump()):
            generated = self.client.post(endpoint, json=ai, headers=admin)
        self.assertEqual(generated.status_code, 201, generated.text)
        self.assertEqual(generated.json()["source"], "ai")
        self.assertEqual(len(self.client.get(endpoint, headers=admin).json()), 1)
        self.assertEqual(self.client.delete(f"{endpoint}/{row['id']}", headers=admin).status_code, 404)
        self.assertEqual(self.client.delete(f"{endpoint}/{row['id']}", headers=student).status_code, 204)
        self.assertEqual(self.client.get(endpoint, headers=student).json(), [])


if __name__ == "__main__":
    unittest.main()
