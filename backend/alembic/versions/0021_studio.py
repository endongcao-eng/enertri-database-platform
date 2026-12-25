from alembic import op
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    func,
)

revision = "v4_7_studio"
down_revision = "v4_7_hardware_designs"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "workspace_files", Column("writing_ai_allowed", Boolean, nullable=False, server_default="0")
    )
    op.create_table(
        "manuscript_versions",
        Column("id", Integer, primary_key=True),
        Column("owner", Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        Column("project", String(32), nullable=False),
        Column("version", Integer, nullable=False),
        Column("title", String(200), nullable=False),
        Column("content", Text, nullable=False),
        Column("created", DateTime(timezone=True), server_default=func.now(), nullable=False),
        UniqueConstraint("project", "version", name="uq_ms_version"),
    )
    op.create_table(
        "form_layouts",
        Column("template", Integer, ForeignKey("template_files.id", ondelete="CASCADE"), primary_key=True),
        Column("version", Integer, nullable=False),
        Column("digest", String(64), nullable=False),
        Column("fields", Text, nullable=False),
        Column("reviewer", Integer, ForeignKey("users.id", ondelete="SET NULL")),
    )
    op.create_table(
        "form_copies",
        Column("id", Integer, primary_key=True),
        Column("template", Integer, ForeignKey("template_files.id", ondelete="CASCADE"), nullable=False),
        Column("owner", Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        Column("layout", Integer, nullable=False),
        Column("version", Integer, nullable=False),
        Column("content", Text, nullable=False),
        Column("preview", LargeBinary),
        UniqueConstraint("template", "owner", "layout", name="uq_form_owner"),
    )
    op.create_table(
        "form_deliveries",
        Column("id", Integer, primary_key=True),
        Column("token", String(64), nullable=False, unique=True),
        Column("owner", Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        Column("reviewer", Integer, ForeignKey("users.id", ondelete="SET NULL"), index=True),
        Column("template", Integer, ForeignKey("template_files.id", ondelete="SET NULL")),
        Column("title", String(512), nullable=False),
        Column("layout", Integer, nullable=False),
        Column("version", Integer, nullable=False),
        Column("payload", Text, nullable=False),
        Column("recipient", String(320), nullable=False),
        Column("purpose", String(180), nullable=False),
        Column("status", String(20), nullable=False),
        Column("attempts", Integer, nullable=False, default=1),
        Column("artifact", LargeBinary, nullable=False),
        Column("reviewed", LargeBinary),
        Column("created", DateTime(timezone=True), server_default=func.now(), nullable=False),
        Column(
            "updated",
            DateTime(timezone=True),
            server_default=func.now(),
            onupdate=func.now(),
            nullable=False,
        ),
    )


def downgrade():
    op.drop_column("workspace_files", "writing_ai_allowed")
    op.drop_table("form_deliveries")
    op.drop_table("form_copies")
    op.drop_table("form_layouts")
    op.drop_table("manuscript_versions")
