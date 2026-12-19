export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelInput {
  id: string;
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
  priority?: number;
}

export interface PlacedLabel {
  id: string;
  anchorX: number;
  anchorY: number;
  /** Top-left corner of the placed label pill in container pixels */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Closest edge point on label box to draw a crisp leader line from the anchor */
  linkX: number;
  linkY: number;
  /** Distance from anchor edge; draw leader line when clearly offset */
  leaderDistance: number;
}

function rectsOverlap(a: ScreenRect, b: ScreenRect, pad = 4): boolean {
  return (
    a.x - pad < b.x + b.w &&
    a.x + a.w + pad > b.x &&
    a.y - pad < b.y + b.h &&
    a.y + a.h + pad > b.y
  );
}

function overlapArea(a: ScreenRect, b: ScreenRect, pad = 4): number {
  const ox = Math.max(0, Math.min(a.x + a.w + pad, b.x + b.w) - Math.max(a.x - pad, b.x));
  const oy = Math.max(0, Math.min(a.y + a.h + pad, b.y + b.h) - Math.max(a.y - pad, b.y));
  return ox * oy;
}

function nearestPointOnRect(px: number, py: number, r: ScreenRect): { x: number; y: number } {
  return {
    x: Math.max(r.x, Math.min(px, r.x + r.w)),
    y: Math.max(r.y, Math.min(py, r.y + r.h)),
  };
}

/**
 * Deterministic screen-space collision-avoidance solver for EV map labels.
 * Keeps every EV marker at its true geographical coordinate while placing
 * compact labels in clean non-overlapping slots with optional leader lines.
 */
export function solveLabelPositions(
  inputs: LabelInput[],
  obstacles: ScreenRect[],
  routePoints: { x: number; y: number }[],
  viewport: { width: number; height: number }
): PlacedLabel[] {
  const margin = 12;
  const placedRects: ScreenRect[] = [];
  const results: PlacedLabel[] = [];

  // Place higher-priority labels first (e.g., selected or low-battery EVs)
  const ordered = [...inputs].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

  // Generate candidate angles & radii around each anchor dot
  const directions = [
    { dx: 1, dy: -0.35 },
    { dx: 1, dy: 0.35 },
    { dx: -1, dy: -0.35 },
    { dx: -1, dy: 0.35 },
    { dx: 0, dy: -1 },
    { dx: 0, dy: 1 },
    { dx: 1, dy: 0 },
    { dx: -1, dy: 0 },
    { dx: 0.72, dy: -0.72 },
    { dx: -0.72, dy: -0.72 },
    { dx: 0.72, dy: 0.72 },
    { dx: -0.72, dy: 0.72 },
  ];
  const radii = [22, 42, 66, 94, 126, 160];

  for (const item of ordered) {
    let bestRect: ScreenRect | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const radius of radii) {
      for (const dir of directions) {
        // Position label relative to anchor edge rather than center for tight clean leader lines
        let cx = item.anchorX + dir.dx * radius;
        let cy = item.anchorY + dir.dy * radius;

        let x =
          dir.dx > 0.3
            ? item.anchorX + Math.round(dir.dx * radius)
            : dir.dx < -0.3
            ? item.anchorX + Math.round(dir.dx * radius) - item.width
            : Math.round(cx - item.width / 2);

        let y =
          dir.dy > 0.6
            ? item.anchorY + Math.round(dir.dy * radius)
            : dir.dy < -0.6
            ? item.anchorY + Math.round(dir.dy * radius) - item.height
            : Math.round(cy - item.height / 2);

        // Keep label strictly inside visible map viewport
        x = Math.max(margin, Math.min(viewport.width - item.width - margin, x));
        y = Math.max(margin + 26, Math.min(viewport.height - item.height - margin, y));

        const cand: ScreenRect = { x, y, w: item.width, h: item.height };

        // Hard penalty for overlapping already-placed labels or map markers
        let score = 0;
        for (const pr of placedRects) {
          if (rectsOverlap(cand, pr, 6)) {
            score += 50_000 + overlapArea(cand, pr, 6) * 20;
          }
        }
        for (const obs of obstacles) {
          if (rectsOverlap(cand, obs, 5)) {
            score += 8_000 + overlapArea(cand, obs, 5) * 10;
          }
        }

        // Gentle penalty for sitting directly across route polylines
        for (let i = 0; i < routePoints.length; i++) {
          const rp = routePoints[i];
          if (
            rp.x >= cand.x - 3 &&
            rp.x <= cand.x + cand.w + 3 &&
            rp.y >= cand.y - 3 &&
            rp.y <= cand.y + cand.h + 3
          ) {
            score += 40;
          }
        }

        // Distance preference: pick closest clean slot
        const edge = nearestPointOnRect(item.anchorX, item.anchorY, cand);
        const dist = Math.hypot(edge.x - item.anchorX, edge.y - item.anchorY);
        score += dist * 1.6;

        // Tiny preference for right-side natural reading flow when tied
        if (dir.dx > 0) score -= 4;

        if (score < bestScore) {
          bestScore = score;
          bestRect = cand;
        }
      }
    }

    const finalRect = bestRect ?? {
      x: Math.max(margin, Math.min(viewport.width - item.width - margin, item.anchorX + 18)),
      y: Math.max(margin, Math.min(viewport.height - item.height - margin, item.anchorY - item.height / 2)),
      w: item.width,
      h: item.height,
    };

    placedRects.push(finalRect);
    const link = nearestPointOnRect(item.anchorX, item.anchorY, finalRect);
    const leaderDistance = Math.hypot(link.x - item.anchorX, link.y - item.anchorY);

    results.push({
      id: item.id,
      anchorX: item.anchorX,
      anchorY: item.anchorY,
      x: finalRect.x,
      y: finalRect.y,
      width: item.width,
      height: item.height,
      linkX: link.x,
      linkY: link.y,
      leaderDistance,
    });
  }

  return results;
}
