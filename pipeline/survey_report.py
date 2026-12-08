"""Render an approved GeoInfraVision survey as an A4 PDF on stdout."""

import json
import sys
from html import escape
from io import BytesIO

from PIL import Image as PillowImage, ImageOps
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


TEAL = colors.HexColor("#0F6B62")
INK = colors.HexColor("#173334")
MUTED = colors.HexColor("#496264")
PALE = colors.HexColor("#EEF5F3")

BODY = ParagraphStyle("body", fontName="Helvetica", fontSize=10, leading=14, textColor=INK, spaceAfter=5)
LABEL = ParagraphStyle("label", parent=BODY, fontSize=8.5, leading=11, textColor=MUTED)
HEADING = ParagraphStyle("heading", parent=BODY, fontName="Helvetica-Bold", fontSize=13,
                         leading=17, spaceBefore=12, spaceAfter=5, keepWithNext=True)
TITLE = ParagraphStyle("title", parent=HEADING, fontSize=23, leading=27, spaceBefore=0)
FINDING = ParagraphStyle("finding", parent=HEADING, fontSize=10.5, leading=14, spaceBefore=7)
METRIC = ParagraphStyle("metric", parent=TITLE, fontSize=17, leading=22, textColor=TEAL, alignment=TA_CENTER)
METRIC_LABEL = ParagraphStyle("metric_label", parent=LABEL, alignment=TA_CENTER)


def paragraph(value, style=BODY):
    return Paragraph(escape(str(value)).replace("\n", "<br/>"), style)


def number(value, suffix=""):
    if value is None:
        return "Unavailable"
    return f"{value:,.2f}".rstrip("0").rstrip(".") + suffix


def image_preview(item, available_width):
    if not item:
        return None
    try:
        with PillowImage.open(item["path"]) as image:
            if image.width * image.height > 24_000_000:
                return None
            image = ImageOps.exif_transpose(image)
            image.thumbnail((1440, 680))
            buffer = BytesIO()
            image.convert("RGB").save(buffer, format="JPEG", quality=86)
            buffer.seek(0)
            scale = min(available_width / image.width, 218 / image.height, 1)
            return Image(buffer, width=image.width * scale, height=image.height * scale, hAlign="LEFT")
    except (OSError, ValueError, PillowImage.DecompressionBombError):
        return None


def report(payload):
    project, survey = payload["project"], payload["survey"]
    plan, road, stats = survey["plan"], survey["road"], survey["stats"]
    result = BytesIO()
    header = f"GeoInfraVision  /  Approved survey {survey['id']}"
    doc = SimpleDocTemplate(result, pagesize=A4, leftMargin=38, rightMargin=38,
                            topMargin=47, bottomMargin=44, title=header, author="GeoInfraVision")
    width = doc.width - 12  # Account for the document frame's internal padding.
    story = [
        paragraph(project["name"], TITLE),
        paragraph(project["location"]),
        paragraph(survey["reason"], LABEL),
    ]
    if project["name"].startswith("Demo · "):
        story.append(paragraph("Simulated measurements and imagery for the prototype demonstration."))

    approval_date = (survey.get("reviewed_at") or "")[:10]
    details = [
        [paragraph("Capture date", LABEL), paragraph(plan.get("captured_on") or "Unavailable"),
         paragraph("Aircraft", LABEL), paragraph(plan.get("aircraft") or "Unavailable")],
        [paragraph("Approved on", LABEL), paragraph(approval_date or "Unavailable"),
         paragraph("Reviewed by", LABEL), paragraph(survey.get("reviewed_by") or "Unavailable")],
    ]
    table = Table(details, colWidths=[width * share for share in (0.16, 0.20, 0.17, 0.47)])
    table.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                               ("TOPPADDING", (0, 0), (-1, -1), 4),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                               ("LINEBELOW", (0, -1), (-1, -1), 0.5, PALE)]))
    story += [table, paragraph("Road assessment", HEADING)]
    if road:
        metrics = [
            (number(road["deficiency_pct"], "%"), "Deficient share"),
            (number(road["assessed_m"], " m"), "Assessed"),
            (number(road["deficient_m"], " m"), "Deficient"),
            (number(road["unassessed_m"], " m"), "Unassessed"),
        ]
        values = [paragraph(value, METRIC if value != "Unavailable" else METRIC_LABEL) for value, _ in metrics]
        labels = [paragraph(label, METRIC_LABEL) for _, label in metrics]
        metrics_table = Table([values, labels], colWidths=[width / len(metrics)] * len(metrics))
        metrics_table.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), PALE),
                                           ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                                           ("TOPPADDING", (0, 0), (-1, 0), 10),
                                           ("BOTTOMPADDING", (0, -1), (-1, -1), 8)]))
        story += [metrics_table, Spacer(1, 6), paragraph(f"Measurement source: {road['source']}"),
                  paragraph("Deficient share = deficient length ÷ assessed length × 100.", LABEL)]
    else:
        story.append(paragraph("Road measurements are unavailable for this survey."))

    story.append(paragraph("Survey evidence", HEADING))
    story.append(paragraph(f"{stats['photos']} photos   |   {stats['geotagged']} GPS-tagged photos   |   {stats['videos']} videos"))
    if stats["inside"] is not None:
        story.append(paragraph(f"{stats['inside']} photo capture points inside the boundary. "
                               "Capture points show camera locations.", LABEL))
    preview = image_preview(payload.get("preview"), width)
    if preview:
        story += [preview, paragraph(payload["preview"]["name"], LABEL)]

    story.append(paragraph("Accepted findings", HEADING))
    if not survey["findings"]:
        story.append(paragraph("No findings were accepted for this survey."))
    media_by_id = {item["id"]: item["name"] for item in survey["media"]}
    for finding in survey["findings"]:
        story.append(paragraph(f"{finding['category']} | {finding['title']}", FINDING))
        evidence = media_by_id.get(finding["media_id"])
        context = [finding["source"]]
        if evidence:
            context.append(evidence)
        if finding["latitude"] is not None and finding["longitude"] is not None:
            context.append(f"{finding['latitude']:.5f}, {finding['longitude']:.5f}")
        story += [paragraph(" | ".join(context), LABEL), paragraph(finding["notes"])]
        if finding["review_note"]:
            story.append(paragraph(f"Verification: {finding['review_note']}", LABEL))
    if survey["review_note"]:
        story += [paragraph("Approval notes", HEADING), paragraph(survey["review_note"])]

    def page(canvas, document):
        left, right = document.leftMargin, A4[0] - document.rightMargin
        canvas.setStrokeColor(TEAL)
        canvas.line(left, A4[1] - 34, right, A4[1] - 34)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(MUTED)
        canvas.drawString(left, A4[1] - 26, header)
        canvas.drawRightString(right, 25, f"Page {document.page}")

    doc.build(story, onFirstPage=page, onLaterPages=page)
    return result.getvalue()


if __name__ == "__main__":
    sys.stdout.buffer.write(report(json.load(sys.stdin)))
