FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8000 \
    DATA_DIR=/app/data

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

RUN useradd --system --uid 1001 app
COPY --chown=app:app app ./app
# DA kit (knowledge, scripts, mock data incl. district aggregate); read-only at runtime
COPY --chown=app:app kit ./kit
# SQLite for conversations + drafts. Not persistent unless CapRover maps a volume to /app/data.
RUN mkdir -p /app/data && chown app:app /app/data
USER app

EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
