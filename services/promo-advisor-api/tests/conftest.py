import os

# Set before app.main is imported: the module builds the app at import time and requires these.
os.environ.setdefault("APP_PASSWORD", "test-password")
os.environ.setdefault("COOKIE_SECURE", "false")
