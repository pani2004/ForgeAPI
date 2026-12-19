# ── Stage 1: dependency builder ──────────────────────────────────────────────
FROM python:3.12.16-slim AS builder

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --prefix=/install -r requirements.txt


# ── Stage 2: runtime image ────────────────────────────────────────────────────
FROM python:3.12.16-slim AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /app

# psycopg[binary] bundles libpq, so no system packages are needed.
COPY --from=builder /install /usr/local

# Copy application source
COPY app/ ./app/

# Non-root user for security. The output dir must exist and be owned by appuser
# before switching users (and before a named volume is first mounted over it).
RUN addgroup --system appgroup && adduser --system --ingroup appgroup appuser \
 && mkdir -p /app/generated_projects \
 && chown -R appuser:appgroup /app/generated_projects
USER appuser

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
