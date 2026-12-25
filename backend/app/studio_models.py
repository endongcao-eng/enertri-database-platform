from sqlalchemy import (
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

from .database import Base


class Manuscript(Base):
    __tablename__ = "manuscript_versions"
    id = Column(Integer, primary_key=True)
    owner = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    project = Column(String(32), nullable=False)
    version = Column(Integer, nullable=False)
    title = Column(String(200), nullable=False)
    content = Column(Text, nullable=False)
    created = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    __table_args__ = (UniqueConstraint("project", "version", name="uq_ms_version"),)


class FormLayout(Base):
    __tablename__ = "form_layouts"
    template = Column(Integer, ForeignKey("template_files.id", ondelete="CASCADE"), primary_key=True)
    version = Column(Integer, nullable=False)
    digest = Column(String(64), nullable=False)
    fields = Column(Text, nullable=False)
    reviewer = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))


class FormCopy(Base):
    __tablename__ = "form_copies"
    id = Column(Integer, primary_key=True)
    template = Column(Integer, ForeignKey("template_files.id", ondelete="CASCADE"), nullable=False)
    owner = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    layout = Column(Integer, nullable=False)
    version = Column(Integer, nullable=False)
    content = Column(Text, nullable=False)
    preview = Column(LargeBinary)
    __table_args__ = (UniqueConstraint("template", "owner", "layout", name="uq_form_owner"),)


class Delivery(Base):
    __tablename__ = "form_deliveries"
    id = Column(Integer, primary_key=True)
    token = Column(String(64), nullable=False, unique=True)
    owner = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    reviewer = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), index=True)
    template = Column(Integer, ForeignKey("template_files.id", ondelete="SET NULL"))
    title = Column(String(512), nullable=False)
    layout = Column(Integer, nullable=False)
    version = Column(Integer, nullable=False)
    payload = Column(Text, nullable=False)
    recipient = Column(String(320), nullable=False)
    purpose = Column(String(180), nullable=False)
    status = Column(String(20), nullable=False)
    attempts = Column(Integer, nullable=False, default=1)
    artifact = Column(LargeBinary, nullable=False)
    reviewed = Column(LargeBinary)
    created = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated = Column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
