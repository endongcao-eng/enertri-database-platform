"""Associate directory-preserving HTML bundles with child categories."""
from alembic import op
import sqlalchemy as sa


revision = "v4_7_html_category_bundles"
down_revision = "v4_7_html_learning_bundles"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("html_learning_assets") as batch_op:
        batch_op.add_column(sa.Column("category_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_html_learning_assets_category_id", "categories", ["category_id"], ["id"], ondelete="SET NULL"
        )
    op.create_index("ix_html_learning_assets_category_id", "html_learning_assets", ["category_id"])


def downgrade() -> None:
    op.drop_index("ix_html_learning_assets_category_id", table_name="html_learning_assets")
    with op.batch_alter_table("html_learning_assets") as batch_op:
        batch_op.drop_constraint("fk_html_learning_assets_category_id", type_="foreignkey")
        batch_op.drop_column("category_id")
