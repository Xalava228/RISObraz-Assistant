// Interpolate the control points of two Bézier contours. The SVG scales
// with the viewport, so resizing and theme switches need no redraw loop.
const waves = document.getElementById("ribbons");

function contour(points, fill, opacity, stroke = "none") {
  const path = document.createElementNS(waves.namespaceURI, "path");
  path.setAttribute("d", "M" + points.slice(0, 2) + " C" + points.slice(2) +
    (fill === "none" ? "" : " V1100 H-10 Z"));
  path.setAttribute("fill", fill);
  path.setAttribute("stroke", stroke);
  path.setAttribute("opacity", opacity);
  waves.append(path);
}

function fold(front, back, count, intensity) {
  contour(front, "url(#shade)", intensity);
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const points = front.map((x, j) => Math.round(x + (back[j] - x) * t));
    const opacity = i === 0 ? .95 : .53 * (1 - t) ** 2;
    contour(points, "none", intensity * opacity, "url(#silk)");
  }
}

fold(
  [-10, 715, 430, 250, 720, 1050, 1040, 700, 1340, 372, 1420, 420, 1610, 505],
  [-10, 925, 360, 375, 700, 480, 1050, 770, 1350, 1020, 1510, 850, 1610, 780],
  48, .42
);
fold(
  [-10, 420, 320, 420, 360, 1010, 935, 665, 1250, 476, 1300, 385, 1610, 600],
  [-10, 940, 320, 470, 450, 490, 920, 790, 1060, 879, 1300, 1050, 1610, 360],
  68, 1
);
fold(
  [-10, 675, 380, 425, 520, 1130, 1080, 795, 1320, 651, 1370, 558, 1610, 690],
  [-10, 1100, 250, 980, 470, 575, 900, 755, 1190, 876, 1370, 1040, 1610, 870],
  44, .6
);
