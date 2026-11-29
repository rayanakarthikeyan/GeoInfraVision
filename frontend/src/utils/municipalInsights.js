/**
 * Converts CV detection summaries (from video timeline or panorama) into
 * plain-language municipal observations and actionable departmental suggestions.
 */
export function buildMunicipalInsights(meta, timelineSamples = []) {
  const base = meta?.municipal_summary || {};

  // Aggregate across timeline samples if available for stronger video-wide accuracy
  const hasTimeline = timelineSamples.length > 0;
  const maxBuildings = hasTimeline
    ? Math.max(...timelineSamples.map((s) => s.municipal_summary?.building_count || 0))
    : base.building_count || 0;
  const maxFloors = hasTimeline
    ? Math.max(...timelineSamples.map((s) => s.municipal_summary?.max_floors || 0))
    : base.max_floors || 0;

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

  // 1. Buildings & Floors
  if (maxBuildings > 0) {
    insights.push({
      category: 'Buildings & Structures',
      priority: maxFloors >= 3 ? 'Medium' : 'Info',
      finding: `Up to ${maxBuildings} building(s) observed in this stretch (tallest ~${maxFloors} floor${maxFloors === 1 ? '' : 's'}).`,
      suggestion:
        maxFloors >= 3
          ? 'Verify building plan sanctions, setback compliance, and fire-safety access for multi-story structures.'
          : 'Cross-check property tax records and verify structural permits against municipal records.',
    });
  } else {
    insights.push({
      category: 'Buildings & Structures',
      priority: 'Info',
      finding: 'No major multi-story buildings detected in this survey stretch.',
      suggestion: 'No immediate building-inspection action required.',
    });
  }

  // 2. Roads & Condition
  if (roadAvailable) {
    if (roadType.includes('Unpaved')) {
      insights.push({
        category: 'Road & Connectivity',
        priority: 'High',
        finding: `Unpaved / dirt road surface detected in this area.`,
        suggestion:
          'Prioritize blacktopping or Cement Concrete (CC) road laying and add side stormwater drains to prevent monsoon waterlogging.',
      });
    } else if (hasDamage) {
      insights.push({
        category: 'Road & Connectivity',
        priority: 'High',
        finding: `${roadType} present, with visible surface wear or pothole spots.`,
        suggestion:
          'Assign Engineering Maintenance team for pothole patching and surface re-carpeting before heavy rain.',
      });
    } else {
      insights.push({
        category: 'Road & Connectivity',
        priority: 'Low',
        finding: `${roadType} detected in generally good, intact condition.`,
        suggestion: 'Routine periodic inspection only; no urgent resurfacing needed.',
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
      finding: 'Overhead electrical wires are present along the street corridor.',
      suggestion:
        'Coordinate with the Electricity Department for safety clearance before any road widening, crane work, or tree trimming; evaluate underground cabling.',
    });
  } else {
    insights.push({
      category: 'Electrical & Utility Lines',
      priority: 'Low',
      finding: 'No low-hanging or prominent overhead electrical wires detected.',
      suggestion: 'Standard utility clearance applies.',
    });
  }

  // 4. Vegetation
  if (avgVeg >= 15) {
    insights.push({
      category: 'Greenery & Trees',
      priority: 'Low',
      finding: `Healthy green cover observed (~${avgVeg}% vegetation across frames).`,
      suggestion:
        wiresAvailable
          ? 'Schedule selective branch trimming where tree canopies approach overhead electrical lines.'
          : 'Maintain existing green cover.',
    });
  } else {
    insights.push({
      category: 'Greenery & Trees',
      priority: 'Medium',
      finding: `Low greenery / tree cover observed (~${avgVeg}% across frames).`,
      suggestion: 'Include avenue tree plantation along road shoulders in the next ward greening drive.',
    });
  }

  // 5. Water Bodies / Lakes / Rivers
  if (waterAvailable) {
    insights.push({
      category: 'Water Bodies & Drainage',
      priority: 'High',
      finding: 'Open water body (lake, river, or canal) detected in the survey area.',
      suggestion:
        'Inspect banks for encroachment, verify 30m no-build buffer compliance, and schedule pre-monsoon desilting.',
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
