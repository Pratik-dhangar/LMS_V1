import os
import sys
from pathlib import Path

# Mark test mode to skip external DB network connections during unit tests
os.environ["TESTING"] = "1"
if os.environ.get("TEST_DATABASE_URL"):
    os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]

# Add apps/server to sys.path
server_root = Path(__file__).resolve().parent.parent
if str(server_root) not in sys.path:
    sys.path.insert(0, str(server_root))
