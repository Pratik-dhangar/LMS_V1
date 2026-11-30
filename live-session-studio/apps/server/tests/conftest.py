import os
import sys
from pathlib import Path

# Mark test mode to skip external DB network connections during unit tests
os.environ["TESTING"] = "1"

# Add apps/server to sys.path
server_root = Path(__file__).resolve().parent.parent
if str(server_root) not in sys.path:
    sys.path.insert(0, str(server_root))
