"""
Ramer-Douglas-Peucker polyline simplification for flat [x0, y0, x1, y1, ...] stroke points.
"""
import math

RDP_EPSILON_FACTOR: float = 0.25


def _perpendicular_distance(
    px: float, py: float, ax: float, ay: float, bx: float, by: float
) -> float:
    """Compute perpendicular distance from point (px, py) to segment (ax, ay)-(bx, by)."""
    dx = bx - ax
    dy = by - ay
    if dx == 0.0 and dy == 0.0:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    proj_x = ax + t * dx
    proj_y = ay + t * dy
    return math.hypot(px - proj_x, py - proj_y)


def _rdp_recursive(points: list[tuple[float, float]], epsilon: float) -> list[tuple[float, float]]:
    if len(points) <= 2:
        return list(points)

    start = points[0]
    end = points[-1]
    max_dist = -1.0
    max_idx = 0

    for i in range(1, len(points) - 1):
        d = _perpendicular_distance(points[i][0], points[i][1], start[0], start[1], end[0], end[1])
        if d > max_dist:
            max_dist = d
            max_idx = i

    if max_dist > epsilon:
        left = _rdp_recursive(points[: max_idx + 1], epsilon)
        right = _rdp_recursive(points[max_idx:], epsilon)
        return left[:-1] + right
    return [start, end]


def simplify_stroke_points(pts: list[float], width: float) -> list[float]:
    """
    Simplify a flat [x0, y0, x1, y1, ...] array using Ramer-Douglas-Peucker
    with epsilon = width * RDP_EPSILON_FACTOR.
    """
    if len(pts) <= 4:
        return [round(float(v), 2) for v in pts]

    # Pair coordinates; drop trailing odd coordinate if malformed
    usable_len = len(pts) - (len(pts) % 2)
    paired: list[tuple[float, float]] = [
        (float(pts[i]), float(pts[i + 1])) for i in range(0, usable_len, 2)
    ]
    if len(paired) <= 2:
        return [round(float(v), 2) for v in pts[:usable_len]]

    epsilon = max(0.0, float(width) * RDP_EPSILON_FACTOR)
    simplified = _rdp_recursive(paired, epsilon)

    result: list[float] = []
    for x, y in simplified:
        result.append(round(x, 2))
        result.append(round(y, 2))
    return result
