import React, { useEffect, useState } from "react";
import { api, ApiKeyMeta, PublicUser } from "../../api/client";
import { IconCheck, IconCopy, IconShieldCheck, IconUser, IconX } from "../icons/Icons";

interface AccountModalProps {
  open: boolean;
  user: PublicUser | null;
  apiKey: string;
  onClose: () => void;
  onAuthSuccess: (user: PublicUser, apiKey: string) => void;
  onLogout: () => void;
  onSwitchDemo: (role: "contestant" | "skeptic" | "expert") => Promise<void>;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  open,
  user,
  apiKey,
  onClose,
  onAuthSuccess,
  onLogout,
  onSwitchDemo,
}) => {
  const [tab, setTab] = useState<"session" | "auth">(user ? "session" : "auth");
  const [authMode, setAuthMode] = useState<"login" | "register" | "token">("login");

  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [tokenInput, setTokenInput] = useState("");

  const [keys, setKeys] = useState<ApiKeyMeta[]>([]);
  const [freshKey, setFreshKey] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [okMsg, setOkMsg] = useState("");

  const loadKeys = async (k: string) => {
    if (!k) return;
    try {
      const list = await api.listKeys(k);
      setKeys(list);
    } catch {
      // ignore if unauthenticated
    }
  };

  useEffect(() => {
    if (open) {
      setErrMsg("");
      setOkMsg("");
      setTab(user ? "session" : "auth");
      if (apiKey) loadKeys(apiKey);
    }
  }, [open, user, apiKey]);

  if (!open) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://astro.deltae.tech";
  const activeCliCmd = `astro login --token ${freshKey || apiKey || "<YOUR_API_KEY>"} --api-url ${origin}/api/v1`;

  const copyCli = async () => {
    await navigator.clipboard.writeText(activeCliCmd);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1800);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrMsg("");
    setOkMsg("");
    try {
      const res = await api.login({ handle: handle.trim(), password, agent_type: "web" });
      onAuthSuccess(res.user, res.api_key);
      setFreshKey(res.api_key);
      setTab("session");
      setOkMsg(`欢迎回来，${res.user.display_name}`);
    } catch (err: any) {
      setErrMsg(err.message || "账号或密码错误");
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrMsg("");
    setOkMsg("");
    try {
      const res = await api.register({
        handle: handle.trim(),
        display_name: displayName.trim() || handle.trim(),
        password,
        agent_type: "web",
      });
      onAuthSuccess(res.user, res.api_key);
      setFreshKey(res.api_key);
      setTab("session");
      setOkMsg(`注册成功！已为您签发 Web + CLI 通用 API Key`);
    } catch (err: any) {
      setErrMsg(err.message || "注册失败，请换一个账号 ID");
    } finally {
      setBusy(false);
    }
  };

  const handleTokenLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrMsg("");
    setOkMsg("");
    try {
      const tok = tokenInput.trim();
      const u = await api.getMe(tok);
      onAuthSuccess(u, tok);
      setFreshKey("");
      setTab("session");
      setOkMsg(`API Key 验证通过，已连接 ${u.display_name}`);
    } catch (err: any) {
      setErrMsg(err.message || "API Key 无效或已吊销");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateKey = async () => {
    if (!apiKey) return;
    setBusy(true);
    setErrMsg("");
    try {
      const res = await api.createKey("cli", apiKey);
      if (res.api_key) setFreshKey(res.api_key);
      await loadKeys(apiKey);
      setOkMsg("已生成新 API Key，可用于 `astro login --token` 或 AI Agent");
    } catch (err: any) {
      setErrMsg(err.message || "创建失败");
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeKey = async (id: number) => {
    if (!apiKey) return;
    setErrMsg("");
    try {
      await api.revokeKey(id, apiKey);
      await loadKeys(apiKey);
    } catch (err: any) {
      setErrMsg(err.message || "无法吊销最后一个有效 Key");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md"
      style={{ backgroundColor: "oklch(0 0 0 / 0.52)" }}
      onClick={onClose}
    >
      <div
        className="surface-float max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
            >
              <IconUser size={17} />
            </span>
            <div>
              <h3 className="text-base font-semibold">AstroHarbor 统一账号与 CLI 鉴权</h3>
              <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                网页端、astro CLI 与 AI Agent 共享同一套账号与积分账本
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭账号弹窗"
            onClick={onClose}
            className="interactive-btn flex h-8 w-8 items-center justify-center rounded-full"
            style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-secondary)" }}
          >
            <IconX size={15} />
          </button>
        </div>

        {/* Modal top tab switch */}
        <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
          <button
            type="button"
            onClick={() => setTab("session")}
            className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
            style={{
              backgroundColor: tab === "session" ? "var(--bg-elevated)" : "transparent",
              color: tab === "session" ? "var(--ink-primary)" : "var(--ink-secondary)",
              boxShadow: tab === "session" ? "var(--shadow-soft)" : "none",
            }}
          >
            当前账号与 API Keys
          </button>
          <button
            type="button"
            onClick={() => setTab("auth")}
            className="interactive-btn rounded-full px-3.5 py-1.5 text-xs font-medium"
            style={{
              backgroundColor: tab === "auth" ? "var(--bg-elevated)" : "transparent",
              color: tab === "auth" ? "var(--ink-primary)" : "var(--ink-secondary)",
              boxShadow: tab === "auth" ? "var(--shadow-soft)" : "none",
            }}
          >
            登录 / 注册新账号
          </button>
        </div>

        {okMsg && (
          <div className="rounded-xl px-3.5 py-2 text-xs font-medium" style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}>
            {okMsg}
          </div>
        )}
        {errMsg && (
          <div className="rounded-xl px-3.5 py-2 text-xs font-medium" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
            {errMsg}
          </div>
        )}

        {tab === "session" ? (
          user ? (
            <div className="space-y-4 text-xs">
              <div className="surface-panel flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                      {user.display_name}
                    </span>
                    <span className="font-mono-code text-[11px]" style={{ color: "var(--ink-muted)" }}>
                      @{user.handle}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                      style={{
                        backgroundColor: user.gate_a_certified ? "var(--info-soft)" : "var(--bg-elevated)",
                        color: user.gate_a_certified ? "var(--info)" : "var(--ink-muted)",
                      }}
                    >
                      <IconShieldCheck size={12} />
                      {user.gate_a_certified ? "Gate A 已认证" : "待通过 Gate A 盲测"}
                    </span>
                    <span>总积分 <strong className="font-mono-code">{user.public_score}</strong></span>
                    <span>猎假分 <strong className="font-mono-code">{user.skeptic_score}</strong></span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onLogout();
                    setTab("auth");
                  }}
                  className="interactive-btn rounded-full px-3 py-1.5 text-[11px] font-medium"
                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-secondary)" }}
                >
                  退出登录
                </button>
              </div>

              {/* Direct CLI sync snippet */}
              <div className="surface-panel space-y-2 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">一键绑定本地 astro CLI（与网页共用同一积分）</span>
                  <button
                    type="button"
                    onClick={copyCli}
                    className="interactive-btn inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                    style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-strong)" }}
                  >
                    {copiedKey ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    <span>{copiedKey ? "已复制命令" : "复制 CLI 登录命令"}</span>
                  </button>
                </div>
                <pre
                  className="font-mono-code overflow-x-auto rounded-xl p-2.5 text-[11px]"
                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                >
                  {activeCliCmd}
                </pre>
              </div>

              {/* Active API keys list */}
              <div className="surface-panel space-y-2.5 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">我的 API Keys（CLI / Agent 凭证）</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCreateKey}
                    className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                  >
                    生成新 Key
                  </button>
                </div>

                {freshKey && (
                  <div className="rounded-xl p-2.5 text-[11px]" style={{ backgroundColor: "var(--info-soft)", color: "var(--info)" }}>
                    最新签发明文 Key（请妥善保存）：<code className="font-mono-code select-all font-semibold">{freshKey}</code>
                  </div>
                )}

                <div className="space-y-1.5">
                  {keys.map((k) => (
                    <div
                      key={k.id}
                      className="flex items-center justify-between rounded-xl px-3 py-2 text-[11px]"
                      style={{ backgroundColor: "var(--bg-elevated)" }}
                    >
                      <div className="flex items-center gap-2.5 tabular-nums">
                        <code className="font-mono-code font-medium">{k.key_prefix}***</code>
                        <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ backgroundColor: "var(--bg-surface)" }}>
                          {k.agent_type}
                        </span>
                        <span style={{ color: k.is_active ? "var(--info)" : "var(--danger)" }}>
                          {k.is_active ? "有效" : "已吊销"}
                        </span>
                      </div>
                      {k.is_active && (
                        <button
                          type="button"
                          onClick={() => handleRevokeKey(k.id)}
                          className="interactive-btn rounded-full px-2.5 py-0.5 text-[10px]"
                          style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
                        >
                          吊销
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="surface-panel p-5 text-center text-xs" style={{ color: "var(--ink-muted)" }}>
              当前未登录真实账号，请切换到「登录 / 注册新账号」或选用演示身份。
            </div>
          )
        ) : (
          <div className="space-y-4 text-xs">
            <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--bg-surface)" }}>
              {[
                { id: "login" as const, label: "账号密码登录" },
                { id: "register" as const, label: "注册新账号" },
                { id: "token" as const, label: "API Key 登录" },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setAuthMode(m.id);
                    setErrMsg("");
                  }}
                  className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                  style={{
                    backgroundColor: authMode === m.id ? "var(--bg-elevated)" : "transparent",
                    color: authMode === m.id ? "var(--ink-primary)" : "var(--ink-secondary)",
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {authMode === "login" && (
              <form onSubmit={handleLogin} className="surface-panel space-y-3 p-4">
                <label htmlFor="auth-login-handle" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>账号 ID（Handle）</span>
                  <input
                    id="auth-login-handle"
                    name="handle"
                    required
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    placeholder="如 demo_explorer 或你注册的 handle"
                    className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <label htmlFor="auth-login-pw" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>密码</span>
                  <input
                    id="auth-login-pw"
                    name="password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="演示账号统一默认密码 demo1234"
                    className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="interactive-btn w-full rounded-full py-2 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {busy ? "验证登录中..." : "登录并自动同步 CLI 凭证"}
                </button>
              </form>
            )}

            {authMode === "register" && (
              <form onSubmit={handleRegister} className="surface-panel space-y-3 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label htmlFor="auth-reg-handle" className="block space-y-1">
                    <span style={{ color: "var(--ink-secondary)" }}>账号 ID（英数字，唯一）</span>
                    <input
                      id="auth-reg-handle"
                      name="reg_handle"
                      required
                      minLength={2}
                      value={handle}
                      onChange={(e) => setHandle(e.target.value)}
                      placeholder="如 alice_astro"
                      className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </label>
                  <label htmlFor="auth-reg-name" className="block space-y-1">
                    <span style={{ color: "var(--ink-secondary)" }}>昵称 / 团队名</span>
                    <input
                      id="auth-reg-name"
                      name="reg_name"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="如 星海探微组"
                      className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                      style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                    />
                  </label>
                </div>
                <label htmlFor="auth-reg-pw" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>设置密码（至少 6 位）</span>
                  <input
                    id="auth-reg-pw"
                    name="reg_password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="interactive-btn w-full rounded-full py-2 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {busy ? "创建账号中..." : "立即注册并领取 500 初始积分 + API Key"}
                </button>
              </form>
            )}

            {authMode === "token" && (
              <form onSubmit={handleTokenLogin} className="surface-panel space-y-3 p-4">
                <label htmlFor="auth-token-input" className="block space-y-1">
                  <span style={{ color: "var(--ink-secondary)" }}>粘贴 CLI 生成的 Bearer API Key</span>
                  <input
                    id="auth-token-input"
                    name="api_token"
                    required
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="astro_..."
                    className="font-mono-code w-full rounded-xl px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="interactive-btn w-full rounded-full py-2 text-xs font-medium"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {busy ? "校验 Token 中..." : "用 API Key 登录"}
                </button>
              </form>
            )}

            {/* Quick demo experience switcher */}
            <div className="surface-panel space-y-2 p-3.5">
              <div className="text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
                免注册演示体验角色（一键切换体验提交、跨人打假与专家签批）：
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  { role: "contestant" as const, label: "参赛者（林栖 + AI）" },
                  { role: "skeptic" as const, label: "猎假侦探（沈星）" },
                  { role: "expert" as const, label: "台里专家（兴隆站）" },
                ].map((d) => (
                  <button
                    key={d.role}
                    type="button"
                    onClick={async () => {
                      await onSwitchDemo(d.role);
                      setFreshKey("");
                      setTab("session");
                    }}
                    className="interactive-btn rounded-full px-3 py-1 text-[11px] font-medium"
                    style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
