/**
 * Converts CV detection summaries (from video timeline or panorama) into
 * plain-language municipal observations and actionable departmental suggestions.
 */
export function buildMunicipalInsights(meta, timelineSamples = []) {
  const base = meta?.municipal_summary || {};

  timelineSamples = timelineSamples.filter((sample) => sample?.municipal_summary);
  const hasTimeline = timelineSamples.length > 0;
  if (!hasTimeline && !Object.keys(base).length) return [];
  const reviewedMax = timelineSamples.reduce((max, sample) => sample.building_source === 'reviewed_frontage'
    ? Math.max(max, sample.buildings?.length || 0) : max, 0);

  const roadSamples = timelineSamples.filter((s) => s.municipal_summary?.road_available);
  const roadAvailable = hasTimeline ? roadSamples.length > 0 : Boolean(base.road_available);
  const roadType =
    roadSamples[0]?.municipal_summary?.road_type || base.road_type || 'None Detected';
  const hasDamage = hasTimeline
    ? roadSamples.some((s) => (s.municipal_summary?.road_damage || '').includes('Damage'))
    : (base.road_damage || '').includes('Damage');

  const wireFrames = timelineSamples.filter(
    (s) => s.municipal_summary?.electrical_wires_available
  ).length;
  const wiresAvailable = hasTimeline ? wireFrames > 0 : Boolean(base.electrical_wires_available);

  const avgVeg = hasTimeline
    ? +(
        timelineSamples.reduce((acc, s) => acc + (s.municipal_summary?.vegetation_pct || 0), 0) /
        timelineSamples.length
      ).toFixed(1)
    : base.vegetation_pct || 0;

  const waterFrames = timelineSamples.filter((s) => s.municipal_summary?.water_body_available).length;
  const waterAvailable = hasTimeline
    ? waterFrames >= Math.max(3, Math.ceil(timelineSamples.length * 0.2))
    : Boolean(base.water_body_available);

  const insights = [];

  insights.push({
    category: 'Buildings & Structures',
    priority: 'Info',
    finding: reviewedMax
      ? `Up to ${reviewedMax} foreground frontage groups are visible in one reviewed frame.`
      : hasTimeline ? 'Inspect structure candidates on individual frames.' : 'Inspect visible structures in the panorama.',
    suggestion: 'Use surveyed footprints or a verified building register for site totals, parcel boundaries, and floor counts.',
  });

  // 2. Roads & Condition
  if (roadAvailable) {
    if (roadType.includes('Unpaved')) {
      insights.push({
        category: 'Road & Connectivity',
        priority: 'High',
        finding: 'The imagery suggests an unpaved road surface.',
        suggestion:
          'Verify the surface and drainage on site before selecting any improvement.',
      });
    } else if (hasDamage) {
      insights.push({
        category: 'Road & Connectivity',
        priority: 'High',
        finding: `${roadType} was suggested. Surface condition needs a closer inspection.`,
        suggestion:
          'Ask the maintenance team to check the surface at ground level and estimate any repair.',
      });
    } else {
      insights.push({
        category: 'Road & Connectivity',
        priority: 'Low',
        finding: `The imagery suggests ${roadType}.`,
        suggestion: 'Check surface condition during the next site inspection.',
      });
    }
  } else {
    insights.push({
      category: 'Road & Connectivity',
      priority: 'Info',
      finding: 'No clear public road corridor visible in the surveyed frames.',
      suggestion: 'Capture a wider street-level or top-down pass if road assessment is required.',
    });
  }

  // 3. Electrical Wires
  if (wiresAvailable) {
    insights.push({
      category: 'Electrical & Utility Lines',
      priority: 'Medium',
      finding: 'The imagery contains lines that may be overhead cables.',
      suggestion:
        'Confirm the line location with the utility operator before road works or tree trimming.',
    });
  } else {
    insights.push({
      category: 'Electrical & Utility Lines',
      priority: 'Low',
      finding: 'Overhead lines could not be established from the available imagery.',
      suggestion: 'Check utility records and site clearances before work.',
    });
  }

  // 4. Vegetation
  if (avgVeg >= 15) {
    insights.push({
      category: 'Greenery & Trees',
      priority: 'Low',
      finding: `Screening estimated about ${avgVeg}% visible vegetation.`,
      suggestion:
        wiresAvailable
          ? 'Schedule selective branch trimming where tree canopies approach overhead electrical lines.'
          : 'Maintain existing green cover.',
    });
  } else {
    insights.push({
      category: 'Greenery & Trees',
      priority: 'Medium',
      finding: `Screening estimated about ${avgVeg}% visible vegetation.`,
      suggestion: 'Review existing street trees and available planting space during the site visit.',
    });
  }

  // 5. Water Bodies / Lakes / Rivers
  if (waterAvailable) {
    insights.push({
      category: 'Water Bodies & Drainage',
      priority: 'High',
      finding: 'Screening flagged a possible open water feature.',
      suggestion:
        'Confirm the feature and its boundaries with a site survey and official mapping.',
    });
  } else {
    insights.push({
      category: 'Water Bodies & Drainage',
      priority: 'Info',
      finding: 'No open lake, river, or major water body detected in this stretch.',
      suggestion: 'Verify covered roadside stormwater drains are clear of debris.',
    });
  }

  return insights;
}

export function downloadInsightsCSV(sourceName, insights) {
  const headers = ['Category', 'Priority', 'Plain-Language Finding', 'Suggested Municipal Action'];
  const rows = insights.map((item) => [
    `"${item.category}"`,
    `"${item.priority}"`,
    `"${item.finding.replace(/"/g, '""')}"`,
    `"${item.suggestion.replace(/"/g, '""')}"`,
  ]);
  const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(sourceName || 'survey').replace(/[^a-zA-Z0-9._-]/g, '_')}_Municipal_Insights.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadPrintableBrief(sourceName, insights) {
  const now = new Date().toLocaleString();
  const rowsHtml = insights
    .map(
      (i) => `
      <tr>
        <td><strong>${i.category}</strong></td>
        <td><span class="badge badge-${i.priority.toLowerCase()}">${i.priority}</span></td>
        <td>${i.finding}</td>
        <td>${i.suggestion}</td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Municipal Field Inspection Report — ${sourceName}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; margin: 32px; line-height: 1.5; }
    h1 { font-size: 22px; margin-bottom: 4px; }
    .meta { color: #475569; font-size: 13px; margin-bottom: 20px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 10px 12px; text-align: left; vertical-align: top; font-size: 13px; }
    th { background: #f1f5f9; }
    .badge { padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: bold; }
    .badge-high { background: #fee2e2; color: #991b1b; }
    .badge-medium { background: #fef3c7; color: #92400e; }
    .badge-low { background: #dcfce7; color: #166534; }
    .badge-info { background: #e0f2fe; color: #075985; }
    @media print { body { margin: 16px; } }
  </style>
</head>
<body>
  <h1>GeoHex — Municipal Field Inspection &amp; Action Report</h1>
  <div class="meta">Source Video / Survey: <strong>${sourceName}</strong> | Generated: ${now}</div>
  <table>
    <thead>
      <tr>
        <th>Department / Area</th>
        <th>Priority</th>
        <th>Field Observation</th>
        <th>Recommended Municipal Action</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(sourceName || 'survey').replace(/[^a-zA-Z0-9._-]/g, '_')}_Action_Brief.html`;
  a.click();
  URL.revokeObjectURL(url);
}
