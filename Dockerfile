# ==============================================================================
# claude-code-ssh — SSH-accessible Claude Code container
# Base: node:24-slim (Debian Bookworm)
# PID 1: s6-overlay v3
# ==============================================================================

# 18.12.2026: base pinned to exactly what production has been running (Node 24.23.0, Debian 12 bookworm,
# Python 3.11). A floating "24-slim" could move to a newer Debian with another Python, and then the Python
# libraries on the /data volume (python3.11 paths) would silently disappear for every agent.
FROM node:24.23.0-bookworm-slim AS base

# ---------- build args --------------------------------------------------------
ARG S6_OVERLAY_VERSION=3.2.0.2

# ---------- locale ------------------------------------------------------------
ENV LANG=en_US.UTF-8 \
    LANGUAGE=en_US:en \
    LC_ALL=en_US.UTF-8

# ---------- system packages ---------------------------------------------------
RUN apt-get update && apt-get install -y --no-install-recommends \
        openssh-server \
        fail2ban \
        rsyslog \
        tmux \
        git \
        curl \
        ripgrep \
        jq \
        sudo \
        libwrap0 \
        procps \
        locales \
        xz-utils \
        ca-certificates \
        gnupg \
    && sed -i 's/^# *en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen \
    && locale-gen \
    && rm -rf /var/lib/apt/lists/*

# ---------- Python libraries of the workspace agents (18.12.2026) -------------
# These ~1.3 GB (141 packages: opencv, scipy, onnxruntime, ffmpeg binary, pyrogram, ...) used to live on the
# 5 GB /data volume (pip install --user) and kept it 95-98% full. Baked into the image they take no volume space.
# workspace-requirements.txt = `pip freeze --user --all` of the volume on 18.12.2026, installed with --no-deps
# so the set is exactly what the agents had. Adding a library later: `pip install --user X` still works
# (goes to /data); put it into workspace-requirements.txt at the next image update to move it off the volume.
# python3-venv: lets agents create virtualenvs in /tmp (the rule: builds and venvs live in /tmp, not on /data).
# hadolint ignore=DL3008,DL3013,DL3042
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 \
        python3-pip \
        python3-venv \
    && rm -rf /var/lib/apt/lists/*
COPY workspace-requirements.txt /tmp/workspace-requirements.txt
# hadolint ignore=DL3013,DL3042
RUN python3 -m pip install --no-cache-dir --break-system-packages --no-deps --root-user-action=ignore \
        -r /tmp/workspace-requirements.txt \
    && rm -f /tmp/workspace-requirements.txt \
    && python3 -s -c "import cv2, scipy, numpy, pandas, onnxruntime, av, PIL, matplotlib, pyrogram, telethon, ccxt, aiohttp, sqlalchemy, cryptography; print('workspace python libs ok')"

# ---------- GitHub CLI --------------------------------------------------------
RUN install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
        -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
    && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
        > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update && apt-get install -y --no-install-recommends gh \
    && rm -rf /var/lib/apt/lists/*

# ---------- Node version manager (n) + pnpm -----------------------------------
# hadolint ignore=DL3016
RUN npm install -g n@10.1.0 pnpm@10.4.1 \
    && npm cache clean --force

# ---------- s6-overlay v3 -----------------------------------------------------
ARG TARGETARCH
RUN case "${TARGETARCH:-amd64}" in \
        amd64)  S6_ARCH="x86_64" ;; \
        arm64)  S6_ARCH="aarch64" ;; \
        *)      S6_ARCH="x86_64" ;; \
    esac \
    && curl -fsSL "https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-noarch.tar.xz" -o /tmp/s6-noarch.tar.xz \
    && curl -fsSL "https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-${S6_ARCH}.tar.xz" -o /tmp/s6-arch.tar.xz \
    && tar -C / -Jxpf /tmp/s6-noarch.tar.xz \
    && tar -C / -Jxpf /tmp/s6-arch.tar.xz \
    && rm -f /tmp/s6-noarch.tar.xz /tmp/s6-arch.tar.xz

# ---------- non-root user -----------------------------------------------------
RUN useradd -m -s /bin/bash -G sudo claude \
    && passwd -d claude \
    && echo "claude ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/claude \
    && chmod 0440 /etc/sudoers.d/claude

# ---------- Claude Code (installed as claude user) ----------------------------
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
USER claude
RUN curl -fsSL https://claude.ai/install.sh | bash
USER root

# ---------- ensure ~/.local/bin is in PATH and UTF-8 locale for all sessions --
RUN printf '%s\n' \
        'export PATH="$HOME/.local/bin:$PATH"' \
        'export LANG=en_US.UTF-8' \
        'export LANGUAGE=en_US:en' \
        'export LC_ALL=en_US.UTF-8' \
    >> /etc/profile.d/claude-code.sh

# ---------- directories & cleanup ---------------------------------------------
RUN mkdir -p /run/sshd /var/log /data \
    && chown claude:claude /data \
    && sed -i 's/^module(load="imklog")/#module(load="imklog")/' /etc/rsyslog.conf \
    && rm -f /etc/ssh/ssh_host_*

# ---------- config files ------------------------------------------------------
COPY sshd_config              /etc/ssh/sshd_config
COPY banner.txt               /etc/ssh/banner.txt
COPY fail2ban/jail.local      /etc/fail2ban/jail.local
COPY fail2ban/action.d/hostsdeny-claude.conf \
                              /etc/fail2ban/action.d/hostsdeny-claude.conf
COPY tmux.conf                /etc/tmux.conf

# ---------- s6-overlay service definitions ------------------------------------
COPY s6-overlay/s6-rc.d/      /etc/s6-overlay/s6-rc.d/

# ---------- scripts -----------------------------------------------------------
COPY scripts/init-setup.sh    /etc/s6-overlay/scripts/init-setup.sh
COPY scripts/stderr-to-json.sh /usr/local/bin/stderr-to-json
RUN chmod +x /etc/s6-overlay/scripts/init-setup.sh /usr/local/bin/stderr-to-json

# ---------- register s6 services in user bundle -------------------------------
RUN for svc in /etc/s6-overlay/s6-rc.d/*/type; do \
        svc_name="$(basename "$(dirname "$svc")")"; \
        if [ "$svc_name" != "user" ] && [ "$svc_name" != "user2" ]; then \
            touch "/etc/s6-overlay/s6-rc.d/user/contents.d/${svc_name}"; \
        fi; \
    done

# ---------- runtime -----------------------------------------------------------
EXPOSE 22

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD ssh-keyscan -T 5 localhost >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/bin/bash", "-c", "exec /init 2> >(stderr-to-json)"]
