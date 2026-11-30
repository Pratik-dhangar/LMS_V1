import os
import sys
from pathlib import Path

# Remove script dir from sys.path so alembic package isn't shadowed by local alembic/ folder
script_dir = str(Path(__file__).resolve().parent)
sys.path = [p for p in sys.path if os.path.abspath(p) != os.path.abspath(script_dir)]

import alembic.config

if __name__ == "__main__":
    ini_path = str(Path(script_dir) / "alembic.ini")
    alembic.config.main(argv=["-c", ini_path, "upgrade", "head"])
