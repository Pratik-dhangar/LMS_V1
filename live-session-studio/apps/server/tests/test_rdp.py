"""
Unit tests for Ramer-Douglas-Peucker polyline simplification (app.v2.rdp).
"""
import math

from app.v2.rdp import RDP_EPSILON_FACTOR, simplify_stroke_points


def test_rdp_epsilon_factor_constant():
    assert RDP_EPSILON_FACTOR == 0.25


def test_rdp_straight_line_collapses_to_two_points():
    # Collinear points along y = 2x
    pts = [0.0, 0.0, 10.0, 20.0, 20.0, 40.0, 30.0, 60.0, 40.0, 80.0]
    simplified = simplify_stroke_points(pts, width=4.0)
    assert simplified == [0.0, 0.0, 40.0, 80.0]


def test_rdp_corner_is_preserved():
    # Sharp 90-degree L-corner well above epsilon = 2.0 * 0.25 = 0.5
    pts = [0.0, 0.0, 50.0, 0.0, 100.0, 0.0, 100.0, 50.0, 100.0, 100.0]
    simplified = simplify_stroke_points(pts, width=2.0)
    # Start, corner (100, 0), and end (100, 100) must remain
    assert simplified == [0.0, 0.0, 100.0, 0.0, 100.0, 100.0]


def test_rdp_output_never_longer_and_endpoints_kept():
    pts = [1.0, 2.0, 3.0, 2.1, 5.0, 10.0, 8.0, 12.0, 15.0, 2.0]
    simplified = simplify_stroke_points(pts, width=4.0)
    assert len(simplified) <= len(pts)
    assert len(simplified) >= 4
    assert simplified[0] == 1.0 and simplified[1] == 2.0
    assert simplified[-2] == 15.0 and simplified[-1] == 2.0


def test_clean_snapped_ellipse_keeps_all_segments_after_rounding():
    pts = [
        value
        for index in range(65)
        for value in (
            120 + 80 * math.cos(index / 64 * math.pi * 2 + 0.3),
            90 + 45 * math.sin(index / 64 * math.pi * 2 + 0.3),
        )
    ]
    expected = [round(value, 2) for value in pts]
    assert simplify_stroke_points(pts, 4) == expected
    assert simplify_stroke_points(expected, 4) == expected
    spiral = [
        value
        for index in range(65)
        for value in (
            (80 - index) * math.cos(index / 64 * math.pi * 2),
            (80 - index) * math.sin(index / 64 * math.pi * 2),
        )
    ]
    assert len(simplify_stroke_points(spiral, 4)) < 130
