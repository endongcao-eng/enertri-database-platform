"""Store user-owned hardware design drafts."""
from alembic import op
import sqlalchemy as sa


revision = "v4_7_hardware_designs"
down_revision = "v4_7_teacher_role"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "hardware_designs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("requirement", sa.Text(), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("design_json", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_hardware_designs_user_id", "hardware_designs", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_hardware_designs_user_id", table_name="hardware_designs")
    op.drop_table("hardware_designs")
