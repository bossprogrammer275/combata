// Usage: node tools/calibration-report.mjs <calibration_dir> <out.md>
// Turns every *.calib.json into a "what you must confirm for this model" checklist.
import fs from 'fs';
const [dir = 'calibration', out = 'CALIBRATION_REPORT.md'] = process.argv.slice(2);
const files = fs.readdirSync(dir).filter(f => f.endsWith('.calib.json') && !f.includes('clip-'));
let md = '# Calibration report (generated)\n\nEvery value below was measured from the model geometry. Items marked **CONFIRM** need a human decision.\n\n';
for (const f of files) {
  const c = JSON.parse(fs.readFileSync(`${dir}/${f}`)); md += `## ${c.id}  \`${c.source}\`\n\n`;
  if (c.anchors && c.handheld) { md += `- type: **weapon** (scale ${c.model.scale} m per model unit, length ${c.measured.lengthM} m)\n- grip -> foregrip palm distance ${c.measured.gripToForegripM} m (clip palm span ${c.measured.clipPalmSpanM} m): foregrip anchor ${c.measured.foregripOnHandguard ? 'lies on' : '**CONFIRM: is OFF**'} the handguard\n- aim fit: bore pitch ${c.aimFit.borePitchDeg}°, butt-to-shoulder ${c.aimFit.buttToRightShoulderJointM} m, left palm needs ${c.aimFit.foregripToLeftPalmMm} mm of IK\n- back sling: ${c.sling.error ?? `tilt ${c.sling.tiltDeg}°, clearance ${c.sling.minClearanceM} m, muzzle ${c.sling.muzzleHeightM} m high`}\n- **CONFIRM** the real length of the weapon (${c.model.realLengthMetres} m was assumed)\n\n`; continue; }
  md += `- detected type: **${c.type}** (confidence ${c.typeConfidence})\n- worldScale ${c.worldScale} m/unit — ${c.worldScaleConfidence}${c.worldScaleSource ? ' (' + c.worldScaleSource + ')' : ''}\n- size ${c.bounds.size.map(v => v.toFixed(2)).join(' x ')} m (x,y,z)\n`;
  if (c.seat) md += `- seat surface ${c.seat.surfaceHeight} m, ${c.seat.slots.length} slot(s), depth ${(c.seat.halfDepth * 2).toFixed(2)} m, sitter faces [${c.seat.facing}]\n`;
  if (c.stairs) c.stairs.flights.forEach(f => { md += `- ${f.id}: ${f.count} treads, rise ${f.rise} m, run ${f.run} m, width ${f.width} m, direction [${f.dir.map(v => v.toFixed(2))}]\n`; });
  if (c.ladder) md += `- ladder: ${c.ladder.rungHeights.length} rungs, spacing ${c.ladder.spacing} m\n`;
  if (c.obstacle && !c.parts) md += `- obstacle: top ${c.obstacle.topHeight} m, depth ${c.obstacle.depth} m, length ${c.obstacle.length} m, ${c.obstacle.flatTop ? 'flat' : 'rounded'} top\n`;
  if (c.parts) c.parts.forEach(p => { md += `- ${p.id} (${p.meshes.join(', ')}): top ${p.obstacle.topHeight} m, depth ${p.obstacle.depth} m, length ${p.obstacle.length} m\n`; });
  if (c.collisionProxyTriangles) md += `- your collision proxies (${c.collisionProxyTriangles} triangles) were found and ignored for measuring\n`;
  (c.needsHumanCheck || []).forEach(n => { md += `- **CONFIRM**: ${n}\n`; });
  md += '\n';
}
fs.writeFileSync(out, md); console.log('wrote', out);
