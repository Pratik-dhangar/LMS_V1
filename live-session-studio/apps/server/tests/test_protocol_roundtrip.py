"""
Round-trip validation tests for Protocol v1 using fixtures.
Verifies that JSON fixtures produced for TypeScript validate cleanly in Python Pydantic models.
"""
import json
from pathlib import Path
import pytest
from pydantic import ValidationError

from app.protocol.models import validate_envelope, validate_typed_message
from app.protocol.generated import MessageType, Role, PeerState

FIXTURES_DIR = Path(__file__).resolve().parent.parent.parent.parent / "packages" / "protocol" / "fixtures"


def test_fixtures_directory_exists():
    assert FIXTURES_DIR.exists(), f"Fixtures directory not found at {FIXTURES_DIR}"


@pytest.mark.parametrize("fixture_file", list(FIXTURES_DIR.glob("*.json")))
def test_validate_all_protocol_fixtures(fixture_file: Path):
    with open(fixture_file, "r", encoding="utf-8") as f:
        data = json.load(f)

    # 1. Validate envelope
    envelope = validate_envelope(data)
    assert envelope.v == 1
    assert envelope.ts > 0

    # 2. Validate typed message & payload
    env, payload = validate_typed_message(data)
    expected_type = "ephemeral" if fixture_file.stem == "view_info" else fixture_file.stem
    assert env.type.value == expected_type
    assert payload is not None
    if fixture_file.stem == "view_info":
        assert getattr(payload, "topic", None) == "view_info"


def test_reject_invalid_protocol_version():
    invalid_data = {
        "v": 2,  # Invalid version
        "type": "peer",
        "ts": 1732958400000,
        "payload": {
            "role": "learner",
            "state": "admitted"
        }
    }
    with pytest.raises(ValidationError):
        validate_envelope(invalid_data)


def test_reject_invalid_object_update_negative_rev():
    invalid_update = {
        "v": 1,
        "type": "object_update",
        "ts": 1732958400000,
        "payload": {
            "id": "obj_1",
            "rev": -1,  # Negative revision must be rejected
            "patch": {}
        }
    }
    with pytest.raises(ValidationError):
        validate_typed_message(invalid_update)
