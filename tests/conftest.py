"""pytest setup for the app tests: puts the app folder (engine.py, oskit.py, ...) on sys.path, as the scripts do."""
import os
import sys

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if APP not in sys.path:
    sys.path.insert(0, APP)
