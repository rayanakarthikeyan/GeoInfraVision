"""Render an approved maintenance work order as an A4 PDF."""
from html import escape
import json
from pathlib import Path
import sys
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def report(data):
    result = BytesIO()
    doc = SimpleDocTemplate(result, pagesize=A4, title=f"GeoInfraVision Work Order {data['id']}")
    styles = getSampleStyleSheet()
    ward = data["ward"]
    priority = data["priority"]
    amount = f"INR {data['cost'] / 100:,.2f}"
    rows = [
        ("Issue", data["category"]), ("Ward", f"{ward['name']} ({ward['id']})"),
        ("Zone", ward["zone"] or "Unspecified"), ("Ward officer", ward["officer"] or "Unassigned"),
        ("Assignee", data["assignee"] or "Unassigned"), ("Coordinates", data["coordinates"]),
        ("Ground location source", data["location_source"]),
        ("Priority", str(priority)), ("Approved estimate", amount), ("Rate reference", data["rate"]),
    ]
    table = Table([[Paragraph(escape(str(label)), styles["BodyText"]), Paragraph(escape(str(value)), styles["BodyText"])]
                   for label, value in rows], colWidths=[140, 300])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#e8f1ef")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"), ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story = [
        Paragraph(f"Work order {data['id']}", styles["Title"]),
        Paragraph("GeoInfraVision municipal maintenance", styles["Heading2"]), table, Spacer(1, 12),
        Paragraph("Issue and repair scope", styles["Heading2"]), Paragraph(escape(data["description"]), styles["BodyText"]),
        Spacer(1, 12),
    ]
    if data.get("photo") and Path(data["photo"]).is_file():
        image = Image(data["photo"])
        ratio = min(440 / image.drawWidth, 190 / image.drawHeight)
        image.drawWidth *= ratio
        image.drawHeight *= ratio
        story.extend([Paragraph("Privacy-masked evidence preview", styles["Heading2"]), image])
    doc.build(story)
    return result.getvalue()


if __name__ == "__main__":
    sys.stdout.buffer.write(report(json.load(sys.stdin)))
