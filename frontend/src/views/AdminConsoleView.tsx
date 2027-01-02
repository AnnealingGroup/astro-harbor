import { formatBeijingTime } from "../utils/time";
import React, { useCallback, useEffect, useState } from "react";
import {
  AdminAuditLogEntry,
  AdminAuthorSubmission,
  AdminOverview,
  AdminPipelineConfigResponse,
  AdminPrincipalInfo,
  AdminSolveDetail,
  AdminSolveSubmission,
  AdminTeamRow,
  AdminUserRow,
  api,
  ApiError,
  ConnectCatalogResponse,
  ConnectMemberRow,
  ConnectUserCandidate,
  PublicUser,
  ReviewPipelineConfig,
} from "../api/client";
import { IconCheck, IconShieldCheck, IconX } from "../components/icons/Icons";
import { IconAnnealingLogo, IconGitHubLogo, IconTashanLogo } from "../components/icons/BrandIcons";
import { ManagedAssetsPanel } from "../components/admin/ManagedAssetsPanel";
import { AdminApiDocsPanel } from "../components/admin/AdminApiDocsPanel";
import { ReviewGovernancePanel } from "../components/admin/ReviewGovernancePanel";
import { AGREEMENT_VERSION, LegalConsentBox, PoweredByCorner } from "../components/ui/LegalConsentBox";

interface AdminConsoleViewProps {
  user?: PublicUser | null;
  oidcEnabled?: boolean;
  oidcLoginUrl?: string;
  breakGlassEnabled?: boolean;
  onOpenAccount?: () => void;
  onBack: () => void;
}

const BREAK_GLASS_STORAGE = "astro_admin_break_glass_key";

type AdminTab = "submissions" | "author" | "reviews" | "teams" | "pipeline" | "assets" | "api-docs" | "audit" | "connect";

function formatErrorMessage(err: unknown): { status?: number; message: string } {
  if (err instanceof ApiError) {
    let detail = err.message;
    try {
      const parsed = JSON.parse(err.message);
      if (parsed && typeof parsed.detail === "string") {
        detail = parsed.detail;
      }
    } catch {
      // keep raw message
    }
    if (err.status === 401) {
      return { status: 401, message: `未登录或会话已失效（401）：${detail}` };
    }
    if (err.status === 403) {
      return { status: 403, message: `权限不足（403）：${detail}` };
    }
    if (err.status === 503) {
      return { status: 503, message: `鉴权服务暂不可用（503）：${detail}` };
    }
    return { status: err.status, message: `请求失败（HTTP ${err.status}）：${detail}` };
  }
  return { message: err instanceof Error ? err.message : "未知错误" };
}

function toScore100(val?: number | null): number {
  if (val === null || val === undefined || Number.isNaN(val)) return 0;
  return val <= 1 ? val * 100 : val;
}

function formatTime(iso?: string | null): string {
  return formatBeijingTime(iso);
}

function authViaLabel(authVia: AdminPrincipalInfo["auth_via"]): string {
  switch (authVia) {
    case "connect_session":
      return "Connect 会话";
    case "connect_bearer":
      return "Connect PAT";
    case "local_session":
      return "本地管理员会话";
    case "break_glass_key":
      return "应急密钥";
    default:
      return authVia;
  }
}

function statusBadgeStyle(status?: string | null): { bg: string; color: string; dot: string } {
  const s = (status || "").toUpperCase();
  if (["SCORED", "VERIFIED", "ACCEPTED", "PASSED", "COMPLETED"].includes(s)) {
    return { bg: "var(--sw-ok-soft)", color: "var(--sw-ok)", dot: "var(--sw-ok)" };
  }
  if (["FAILED", "ZEROED", "REJECTED", "EVAL_FAILED", "ERROR"].includes(s)) {
    return { bg: "var(--sw-danger-soft)", color: "var(--sw-danger)", dot: "var(--sw-danger)" };
  }
  if (["QUEUED", "RUNNING", "PENDING", "REVIEWING"].includes(s)) {
    return { bg: "var(--sw-warn-soft)", color: "var(--sw-warn)", dot: "var(--sw-warn)" };
  }
  return { bg: "var(--sw-glass-bg)", color: "var(--sw-muted)", dot: "var(--sw-dim)" };
}

const FALLBACK_PERMISSION_META: Record<string, { name: string; category: string; description: string }> = {
  "*": {
    name: "全部应用权限",
    category: "通配权限",
    description: "拥有本应用内全部功能与管理权限",
  },
  "admin:*": {
    name: "全部后台管理权限",
    category: "后台管理",
    description: "涵盖后台查看、复核覆写、审计日志、Pipeline 配置与成员授权",
  },
  "competition:*": {
    name: "全部赛事权限",
    category: "赛事权限",
    description: "涵盖浏览赛题、参赛提交与质证挑战",
  },
  "resource:*": {
    name: "全部资源读写",
    category: "基础资源",
    description: "涵盖平台通用资源的读取与写入",
  },
  "resource:read": {
    name: "读取平台资源",
    category: "基础资源",
    description: "读取公开或授权范围内的平台数据资源",
  },
  "resource:write": {
    name: "写入平台资源",
    category: "基础资源",
    description: "创建或更新本人名下的平台资源",
  },
  "platform:manage": {
    name: "Connect 应用权限管理",
    category: "平台治理",
    description: "可在 Annealing Connect 控制台管理本应用的角色、权限与成员",
  },
};

function expandWildcardPermissions(permKey: string, allKeys: string[]): string[] {
  if (permKey === "*") return allKeys;
  if (permKey.endsWith(":*")) {
    const prefix = permKey.slice(0, -1);
    return allKeys.filter((k) => k.startsWith(prefix) && !k.endsWith(":*"));
  }
  return [];
}

interface NumberStepperProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
}

const NumberStepper: React.FC<NumberStepperProps> = ({
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  disabled = false,
  compact = false,
  className = "",
}) => {
  const clamp = (n: number) => {
    const safe = Number.isFinite(n) ? n : min;
    return Math.min(max, Math.max(min, Math.round(safe * 1000) / 1000));
  };

  return (
    <div className={`sw-stepper ${compact ? "is-compact" : ""} ${disabled ? "is-disabled" : ""} ${className}`}>
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled || value <= min}
        onClick={() => onChange(clamp(value - step))}
        aria-label="减少"
        className="sw-stepper-btn"
      >
        −
      </button>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value}
        onChange={(e) => {
          const parsed = e.target.value === "" ? min : Number(e.target.value);
          if (!Number.isNaN(parsed)) onChange(clamp(parsed));
        }}
        className="sw-stepper-input sw-mono"
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled || value >= max}
        onClick={() => onChange(clamp(value + step))}
        aria-label="增加"
        className="sw-stepper-btn"
      >
        +
      </button>
    </div>
  );
};

interface PaginationBarProps {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  pageSizeOptions?: number[];
  loading?: boolean;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
}

const PaginationBar: React.FC<PaginationBarProps> = ({
  page,
  totalPages,
  total,
  pageSize,
  pageSizeOptions = [10, 20, 50],
  loading = false,
  onPageChange,
  onPageSizeChange,
}) => {
  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotalPages);

  // Build compact page button list (max ~7 slots with ellipsis)
  const pages: (number | "...")[] = [];
  if (safeTotalPages <= 7) {
    for (let i = 1; i <= safeTotalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (safePage > 3) pages.push("...");
    const start = Math.max(2, safePage - 1);
    const end = Math.min(safeTotalPages - 1, safePage + 1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (safePage < safeTotalPages - 2) pages.push("...");
    pages.push(safeTotalPages);
  }

  return (
    <div
      className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t pt-3 text-xs"
      style={{ borderColor: "var(--sw-divider)", color: "var(--sw-muted)" }}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="sw-mono text-[11.5px]">
          共 {total} 条 · 第 {safePage} / {safeTotalPages} 页
        </span>
        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5 text-[11.5px]">
            <span>每页</span>
            <select
              value={pageSize}
              disabled={loading}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="sw-input sw-mono !w-auto !py-0.5 !px-2 text-[11.5px]"
            >
              {pageSizeOptions.map((sz) => (
                <option key={sz} value={sz}>
                  {sz} 条
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={loading || safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="sw-btn-sm !py-1 !px-2.5 disabled:opacity-40"
        >
          上一页
        </button>
        {pages.map((p, idx) =>
          p === "..." ? (
            <span key={`e-${idx}`} className="px-1.5 text-[11px]" style={{ color: "var(--sw-dim)" }}>
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              disabled={loading}
              onClick={() => onPageChange(p)}
              className="sw-mono rounded-lg px-2.5 py-1 text-[11.5px] transition-colors"
              style={{
                backgroundColor: p === safePage ? "var(--sw-gold-soft)" : "var(--sw-glass-bg)",
                color: p === safePage ? "var(--sw-gold)" : "var(--sw-muted)",
                fontWeight: p === safePage ? 600 : 400,
              }}
            >
              {p}
            </button>
          )
        )}
        <button
          type="button"
          disabled={loading || safePage >= safeTotalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="sw-btn-sm !py-1 !px-2.5 disabled:opacity-40"
        >
          下一页
        </button>
      </div>
    </div>
  );
};

export const AdminConsoleView: React.FC<AdminConsoleViewProps> = ({
  user = null,
  oidcEnabled = true,
  oidcLoginUrl = "/api/v1/auth/oidc/login",
  breakGlassEnabled = false,
  onOpenAccount,
  onBack,
}) => {
  const [principal, setPrincipal] = useState<AdminPrincipalInfo | null>(null);
  const [breakGlassKey, setBreakGlassKey] = useState<string>("");
  const [breakGlassInput, setBreakGlassInput] = useState<string>("");
  const [showKey, setShowKey] = useState<boolean>(false);
  const [showBreakGlassForm, setShowBreakGlassForm] = useState<boolean>(false);

  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [authStatus, setAuthStatus] = useState<number | undefined>(undefined);
  const [authError, setAuthError] = useState<string>("");
  const [adminLegalAgreed, setAdminLegalAgreed] = useState<boolean>(false);
  const [adminLegalError, setAdminLegalError] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<AdminTab>(() => {
    if (typeof window !== "undefined") {
      const sec = new URLSearchParams(window.location.search).get("section");
      if (
        sec === "submissions" ||
        sec === "author" ||
        sec === "reviews" ||
        sec === "teams" ||
        sec === "pipeline" ||
        sec === "assets" ||
        sec === "api-docs" ||
        sec === "audit" ||
        sec === "connect"
      ) {
        return sec;
      }
    }
    return "submissions";
  });
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [solveRows, setSolveRows] = useState<AdminSolveSubmission[]>([]);
  const [solvePage, setSolvePage] = useState<number>(1);
  const [solvePageSize, setSolvePageSize] = useState<number>(20);
  const [solveTotal, setSolveTotal] = useState<number>(0);
  const [solveTotalPages, setSolveTotalPages] = useState<number>(1);

  const [authorRows, setAuthorRows] = useState<AdminAuthorSubmission[]>([]);
  const [authorPage, setAuthorPage] = useState<number>(1);
  const [authorPageSize, setAuthorPageSize] = useState<number>(20);
  const [authorTotal, setAuthorTotal] = useState<number>(0);
  const [authorTotalPages, setAuthorTotalPages] = useState<number>(1);

  const [auditRows, setAuditRows] = useState<AdminAuditLogEntry[]>([]);
  const [auditPage, setAuditPage] = useState<number>(1);
  const [auditPageSize, setAuditPageSize] = useState<number>(20);
  const [auditTotal, setAuditTotal] = useState<number>(0);
  const [auditTotalPages, setAuditTotalPages] = useState<number>(1);
  const [auditQueryFilter, setAuditQueryFilter] = useState<string>("");

  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [dataError, setDataError] = useState<string>("");
  const [toast, setToast] = useState<string>("");

  // Filters
  const [solveQueryFilter, setSolveQueryFilter] = useState<string>("");
  const [solveTrackFilter, setSolveTrackFilter] = useState<string>("");
  const [solveStatusFilter, setSolveStatusFilter] = useState<string>("");
  const [authorQueryFilter, setAuthorQueryFilter] = useState<string>("");
  const [authorStatusFilter, setAuthorStatusFilter] = useState<string>("");
  const [authorGradeFilter, setAuthorGradeFilter] = useState<string>("");

  // Inspect author L0-L5 review detail modal & solve detail modal
  const [inspectingAuthor, setInspectingAuthor] = useState<AdminAuthorSubmission | null>(null);
  const [inspectingSolve, setInspectingSolve] = useState<AdminSolveDetail | null>(null);
  const [solveDetailLoading, setSolveDetailLoading] = useState<boolean>(false);
  const [authorRerunningId, setAuthorRerunningId] = useState<number | null>(null);
  const [exportingDataset, setExportingDataset] = useState<string>("");

  // Teams & Users tab state
  const [teamsSubTab, setTeamsSubTab] = useState<"teams" | "users">("teams");
  const [teamRows, setTeamRows] = useState<AdminTeamRow[]>([]);
  const [teamsPage, setTeamsPage] = useState<number>(1);
  const [teamsPageSize, setTeamsPageSize] = useState<number>(20);
  const [teamsTotal, setTeamsTotal] = useState<number>(0);
  const [teamsTotalPages, setTeamsTotalPages] = useState<number>(1);
  const [teamsQueryFilter, setTeamsQueryFilter] = useState<string>("");
  const [teamsLoading, setTeamsLoading] = useState<boolean>(false);
  const [teamsError, setTeamsError] = useState<string>("");
  const [addingMemberTeamId, setAddingMemberTeamId] = useState<number | null>(null);
  const [addingMemberIdentifier, setAddingMemberIdentifier] = useState<string>("");

  const [userRows, setUserRows] = useState<AdminUserRow[]>([]);
  const [usersPage, setUsersPage] = useState<number>(1);
  const [usersPageSize, setUsersPageSize] = useState<number>(20);
  const [usersTotal, setUsersTotal] = useState<number>(0);
  const [usersTotalPages, setUsersTotalPages] = useState<number>(1);
  const [usersQueryFilter, setUsersQueryFilter] = useState<string>("");

  // Dynamic Pipeline & Rubrics Config state
  const [pipelineMeta, setPipelineMeta] = useState<AdminPipelineConfigResponse | null>(null);
  const [pipelineDraft, setPipelineDraft] = useState<ReviewPipelineConfig | null>(null);
  const [pipelineLoading, setPipelineLoading] = useState<boolean>(false);
  const [pipelineSaving, setPipelineSaving] = useState<boolean>(false);
  const [pipelineError, setPipelineError] = useState<string>("");
  const [pipelineReason, setPipelineReason] = useState<string>("调整审核 Pipeline 阈值与 Rubrics 配置");
  const [pipelineActor, setPipelineActor] = useState<string>("");

  // Override modals
  const [editingSolve, setEditingSolve] = useState<AdminSolveSubmission | null>(null);
  const [solveActor, setSolveActor] = useState<string>("");
  const [solveReason, setSolveReason] = useState<string>("");
  const [solveReward, setSolveReward] = useState<string>("");
  const [solveNewStatus, setSolveNewStatus] = useState<string>("");
  const [overrideSubmitting, setOverrideSubmitting] = useState<boolean>(false);
  const [overrideError, setOverrideError] = useState<string>("");

  const [editingAuthor, setEditingAuthor] = useState<AdminAuthorSubmission | null>(null);
  const [authorActor, setAuthorActor] = useState<string>("");
  const [authorReason, setAuthorReason] = useState<string>("");
  const [authorScore, setAuthorScore] = useState<string>("");
  const [authorGrade, setAuthorGrade] = useState<string>("");
  const [authorPassed, setAuthorPassed] = useState<string>("unchanged");

  // Connect RBAC Overview & Quick Member Role Assignment state
  const [connectCatalog, setConnectCatalog] = useState<ConnectCatalogResponse | null>(null);
  const [connectMembers, setConnectMembers] = useState<ConnectMemberRow[]>([]);
  const [connectMembersTotal, setConnectMembersTotal] = useState<number>(0);
  const [memberPage, setMemberPage] = useState<number>(1);
  const [memberPageSize, setMemberPageSize] = useState<number>(15);
  const [memberTotalPages, setMemberTotalPages] = useState<number>(1);
  const [inspectedRoleKey, setInspectedRoleKey] = useState<string | null>(null);
  const [rolesTableExpanded, setRolesTableExpanded] = useState<boolean>(false);
  const [connectLoading, setConnectLoading] = useState<boolean>(false);
  const [connectSyncing, setConnectSyncing] = useState<boolean>(false);
  const [connectError, setConnectError] = useState<string>("");
  const [memberSearchQuery, setMemberSearchQuery] = useState<string>("");
  const [memberModalOpen, setMemberModalOpen] = useState<boolean>(false);
  const [memberModalEditing, setMemberModalEditing] = useState<ConnectMemberRow | null>(null);
  const [userSearchQuery, setUserSearchQuery] = useState<string>("");
  const [userCandidates, setUserCandidates] = useState<ConnectUserCandidate[]>([]);
  const [targetIdentifier, setTargetIdentifier] = useState<string>("");
  const [selectedRoles, setSelectedRoles] = useState<string[]>(["reviewer"]);
  const [memberActor, setMemberActor] = useState<string>("");
  const [memberSaving, setMemberSaving] = useState<boolean>(false);
  const [memberModalError, setMemberModalError] = useState<string>("");

  const clearBreakGlass = useCallback(() => {
    setBreakGlassKey("");
    setBreakGlassInput("");
    try {
      sessionStorage.removeItem(BREAK_GLASS_STORAGE);
    } catch {
      // ignore storage errors
    }
  }, []);

  const loadAllData = useCallback(
    async (
      me: AdminPrincipalInfo,
      keyOverride?: string,
      opts?: {
        solveQ?: string;
        solveTrack?: string;
        solveStatus?: string;
        solvePage?: number;
        solvePageSize?: number;
        authorQ?: string;
        authorStatus?: string;
        authorGrade?: string;
        authorPage?: number;
        authorPageSize?: number;
        auditQ?: string;
        auditPage?: number;
        auditPageSize?: number;
      }
    ) => {
      const effectiveKey = keyOverride || undefined;
      const sPage = opts?.solvePage ?? solvePage;
      const sSize = opts?.solvePageSize ?? solvePageSize;
      const aPage = opts?.authorPage ?? authorPage;
      const aSize = opts?.authorPageSize ?? authorPageSize;
      const uPage = opts?.auditPage ?? auditPage;
      const uSize = opts?.auditPageSize ?? auditPageSize;

      setDataLoading(true);
      setDataError("");
      try {
        const tasks: Promise<void>[] = [];
        if (me.capabilities.can_read) {
          tasks.push(
            api.adminGetOverview(effectiveKey).then((ov) => setOverview(ov)),
            api
              .adminListSolveSubmissionsPage(effectiveKey, {
                q: opts?.solveQ ?? solveQueryFilter,
                track: opts?.solveTrack ?? solveTrackFilter,
                status: opts?.solveStatus ?? solveStatusFilter,
                page: sPage,
                pageSize: sSize,
              })
              .then((res) => {
                setSolveRows(res.items);
                setSolveTotal(res.total);
                setSolvePage(res.page);
                setSolvePageSize(res.page_size);
                setSolveTotalPages(res.total_pages);
              }),
            api
              .adminListAuthorSubmissionsPage(effectiveKey, {
                q: opts?.authorQ ?? authorQueryFilter,
                status: opts?.authorStatus ?? authorStatusFilter,
                grade: opts?.authorGrade ?? authorGradeFilter,
                page: aPage,
                pageSize: aSize,
              })
              .then((res) => {
                setAuthorRows(res.items);
                setAuthorTotal(res.total);
                setAuthorPage(res.page);
                setAuthorPageSize(res.page_size);
                setAuthorTotalPages(res.total_pages);
              })
          );
        } else {
          setOverview(null);
          setSolveRows([]);
          setSolveTotal(0);
          setSolveTotalPages(1);
          setAuthorRows([]);
          setAuthorTotal(0);
          setAuthorTotalPages(1);
        }
        if (me.capabilities.can_view_audit) {
          tasks.push(
            api
              .adminListAuditLogsPage(effectiveKey, {
                q: opts?.auditQ ?? auditQueryFilter,
                page: uPage,
                pageSize: uSize,
              })
              .then((res) => {
                setAuditRows(res.items);
                setAuditTotal(res.total);
                setAuditPage(res.page);
                setAuditPageSize(res.page_size);
                setAuditTotalPages(res.total_pages);
              })
          );
        } else {
          setAuditRows([]);
          setAuditTotal(0);
          setAuditTotalPages(1);
        }
        await Promise.all(tasks);
      } catch (err) {
        const parsed = formatErrorMessage(err);
        if (parsed.status === 401 || parsed.status === 403) {
          setPrincipal(null);
          setAuthStatus(parsed.status);
          setAuthError(parsed.message);
        } else {
          setDataError(parsed.message);
        }
      } finally {
        setDataLoading(false);
      }
    },
    [
      solveQueryFilter,
      solveTrackFilter,
      solveStatusFilter,
      solvePage,
      solvePageSize,
      authorQueryFilter,
      authorStatusFilter,
      authorGradeFilter,
      authorPage,
      authorPageSize,
      auditQueryFilter,
      auditPage,
      auditPageSize,
    ]
  );

  const loadSolveOnly = useCallback(
    async (nextPage: number, nextSize = solvePageSize, overrides?: { q?: string; track?: string; status?: string }) => {
      const effectiveKey = breakGlassKey || undefined;
      setDataLoading(true);
      setDataError("");
      try {
        const res = await api.adminListSolveSubmissionsPage(effectiveKey, {
          q: overrides?.q ?? solveQueryFilter,
          track: overrides?.track ?? solveTrackFilter,
          status: overrides?.status ?? solveStatusFilter,
          page: nextPage,
          pageSize: nextSize,
        });
        setSolveRows(res.items);
        setSolveTotal(res.total);
        setSolvePage(res.page);
        setSolvePageSize(res.page_size);
        setSolveTotalPages(res.total_pages);
      } catch (err) {
        setDataError(formatErrorMessage(err).message);
      } finally {
        setDataLoading(false);
      }
    },
    [breakGlassKey, solveQueryFilter, solveTrackFilter, solveStatusFilter, solvePageSize]
  );

  const loadAuthorOnly = useCallback(
    async (nextPage: number, nextSize = authorPageSize, overrides?: { q?: string; status?: string; grade?: string }) => {
      const effectiveKey = breakGlassKey || undefined;
      setDataLoading(true);
      setDataError("");
      try {
        const res = await api.adminListAuthorSubmissionsPage(effectiveKey, {
          q: overrides?.q ?? authorQueryFilter,
          status: overrides?.status ?? authorStatusFilter,
          grade: overrides?.grade ?? authorGradeFilter,
          page: nextPage,
          pageSize: nextSize,
        });
        setAuthorRows(res.items);
        setAuthorTotal(res.total);
        setAuthorPage(res.page);
        setAuthorPageSize(res.page_size);
        setAuthorTotalPages(res.total_pages);
      } catch (err) {
        setDataError(formatErrorMessage(err).message);
      } finally {
        setDataLoading(false);
      }
    },
    [breakGlassKey, authorQueryFilter, authorStatusFilter, authorGradeFilter, authorPageSize]
  );

  const loadAuditOnly = useCallback(
    async (nextPage: number, nextSize = auditPageSize, qOverride?: string) => {
      const effectiveKey = breakGlassKey || undefined;
      setDataLoading(true);
      setDataError("");
      try {
        const res = await api.adminListAuditLogsPage(effectiveKey, {
          q: qOverride ?? auditQueryFilter,
          page: nextPage,
          pageSize: nextSize,
        });
        setAuditRows(res.items);
        setAuditTotal(res.total);
        setAuditPage(res.page);
        setAuditPageSize(res.page_size);
        setAuditTotalPages(res.total_pages);
      } catch (err) {
        setDataError(formatErrorMessage(err).message);
      } finally {
        setDataLoading(false);
      }
    },
    [breakGlassKey, auditQueryFilter, auditPageSize]
  );

  const verifyAccess = useCallback(
    async (candidateBreakGlassKey?: string) => {
      const trimmedKey = (candidateBreakGlassKey || "").trim();
      setAuthLoading(true);
      setAuthError("");
      setAuthStatus(undefined);
      try {
        const me = await api.adminGetMe(trimmedKey || undefined);
        setPrincipal(me);
        if (trimmedKey) {
          setBreakGlassKey(trimmedKey);
          try {
            sessionStorage.setItem(BREAK_GLASS_STORAGE, trimmedKey);
          } catch {
            // ignore storage errors
          }
        }
        if (!me.capabilities.can_read && me.capabilities.can_view_audit) {
          setActiveTab("audit");
        }
        await loadAllData(me, trimmedKey || undefined);
      } catch (err) {
        if (trimmedKey) {
          clearBreakGlass();
        }
        const parsed = formatErrorMessage(err);
        setPrincipal(null);
        setAuthStatus(parsed.status);
        setAuthError(parsed.message);
      } finally {
        setAuthLoading(false);
      }
    },
    [loadAllData, clearBreakGlass]
  );

  // Auto-authenticate via Connect WebSession (or saved tab break-glass key if present)
  useEffect(() => {
    let savedKey = "";
    try {
      savedKey = sessionStorage.getItem(BREAK_GLASS_STORAGE) || "";
    } catch {
      // ignore storage errors
    }
    void verifyAccess(savedKey || undefined);
  }, [user?.id, user?.connect_sub, verifyAccess]);

  const handleBreakGlassSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!breakGlassInput.trim()) {
      setAuthError("请输入应急 X-Admin-Key。");
      return;
    }
    void verifyAccess(breakGlassInput.trim());
  };

  const isBreakGlassMode = principal?.auth_via === "break_glass_key";
  const canRead = Boolean(principal?.capabilities.can_read);
  const canOverride = Boolean(principal?.capabilities.can_override);
  const canViewAudit = Boolean(principal?.capabilities.can_view_audit);
  const canManagePipeline = Boolean(principal?.capabilities.can_manage_pipeline);
  const canManageMembers = Boolean(principal?.capabilities.can_manage_members);

  const loadPipelineConfig = useCallback(async (keyOverride?: string) => {
    setPipelineLoading(true);
    setPipelineError("");
    try {
      const res = await api.adminGetPipelineConfig(keyOverride || undefined);
      setPipelineMeta(res);
      setPipelineDraft(JSON.parse(JSON.stringify(res.config)) as ReviewPipelineConfig);
    } catch (err) {
      setPipelineError(formatErrorMessage(err).message);
    } finally {
      setPipelineLoading(false);
    }
  }, []);

  const loadTeamsAndUsers = useCallback(
    async (
      keyOverride?: string,
      opts?: {
        teamsPage?: number;
        teamsPageSize?: number;
        teamsQ?: string;
        usersPage?: number;
        usersPageSize?: number;
        usersQ?: string;
      }
    ) => {
      const effectiveKey = keyOverride || undefined;
      setTeamsLoading(true);
      setTeamsError("");
      try {
        const [tRes, uRes] = await Promise.all([
          api.adminListTeamsPage(effectiveKey, {
            q: opts?.teamsQ ?? teamsQueryFilter,
            page: opts?.teamsPage ?? teamsPage,
            pageSize: opts?.teamsPageSize ?? teamsPageSize,
          }),
          api.adminListUsersPage(effectiveKey, {
            q: opts?.usersQ ?? usersQueryFilter,
            page: opts?.usersPage ?? usersPage,
            pageSize: opts?.usersPageSize ?? usersPageSize,
          }),
        ]);
        setTeamRows(tRes.items);
        setTeamsTotal(tRes.total);
        setTeamsPage(tRes.page);
        setTeamsPageSize(tRes.page_size);
        setTeamsTotalPages(tRes.total_pages);

        setUserRows(uRes.items);
        setUsersTotal(uRes.total);
        setUsersPage(uRes.page);
        setUsersPageSize(uRes.page_size);
        setUsersTotalPages(uRes.total_pages);
      } catch (err) {
        setTeamsError(formatErrorMessage(err).message);
      } finally {
        setTeamsLoading(false);
      }
    },
    [teamsQueryFilter, teamsPage, teamsPageSize, usersQueryFilter, usersPage, usersPageSize]
  );

  useEffect(() => {
    if (principal && activeTab === "teams" && canRead) {
      void loadTeamsAndUsers(breakGlassKey || undefined);
    }
  }, [principal, activeTab, canRead, breakGlassKey, loadTeamsAndUsers]);

  const handleOpenSolveDetail = async (submissionId: number) => {
    setSolveDetailLoading(true);
    setDataError("");
    try {
      const detail = await api.adminGetSolveSubmissionDetail(breakGlassKey || undefined, submissionId);
      setInspectingSolve(detail);
    } catch (err) {
      setDataError(formatErrorMessage(err).message);
    } finally {
      setSolveDetailLoading(false);
    }
  };

  const handleRerunAuthor = async (pkg: AdminAuthorSubmission) => {
    if (!principal || !canOverride) return;
    if (!window.confirm(`确定重新触发出题提交 #${pkg.id}（${pkg.title}）的自动评审吗？`)) return;
    setAuthorRerunningId(pkg.id);
    setDataError("");
    try {
      const res = await api.adminRerunAuthorSubmission(breakGlassKey || undefined, pkg.id, {
        actor: isBreakGlassMode ? (user?.handle || "ops") : undefined,
        reason: `管理员手动触发出题包 #${pkg.id} 重新评审`,
      });
      setToast(`已重新排队评审 #${res.package_id}（审计 #${res.audit_id}）`);
      setTimeout(() => setToast(""), 4500);
      await loadAuthorOnly(authorPage);
    } catch (err) {
      setDataError(formatErrorMessage(err).message);
    } finally {
      setAuthorRerunningId(null);
    }
  };

  const handleDownloadAuthorPkg = async (pkg: AdminAuthorSubmission) => {
    setDataError("");
    try {
      await api.adminDownloadAuthorPackage(breakGlassKey || undefined, pkg.id, pkg.package_filename || undefined);
    } catch (err) {
      setDataError(formatErrorMessage(err).message);
    }
  };

  const handleExportDataset = async (dataset: "submissions" | "author" | "teams" | "users" | "audit") => {
    setExportingDataset(dataset);
    setDataError("");
    try {
      await api.adminExportDataset(breakGlassKey || undefined, dataset, "csv");
      setToast(`已导出 ${dataset} CSV 文件`);
      setTimeout(() => setToast(""), 3500);
    } catch (err) {
      setDataError(formatErrorMessage(err).message);
    } finally {
      setExportingDataset("");
    }
  };

  const handleAdminAddTeamMember = async (teamId: number) => {
    if (!principal || !canOverride || !addingMemberIdentifier.trim()) return;
    setTeamsError("");
    try {
      const res = await api.adminAddTeamMember(breakGlassKey || undefined, teamId, {
        identifier: addingMemberIdentifier.trim(),
        actor: isBreakGlassMode ? (user?.handle || "ops") : undefined,
        reason: `管理员将 ${addingMemberIdentifier.trim()} 加入队伍 #${teamId}`,
      });
      setAddingMemberTeamId(null);
      setAddingMemberIdentifier("");
      setToast(`已添加队员至「${res.team.name}」（审计 #${res.audit_id}）`);
      setTimeout(() => setToast(""), 4500);
      await loadTeamsAndUsers(breakGlassKey || undefined);
    } catch (err) {
      setTeamsError(formatErrorMessage(err).message);
    }
  };

  const handleAdminRemoveTeamMember = async (teamId: number, userId: number, handle: string) => {
    if (!principal || !canOverride) return;
    if (!window.confirm(`确定将 @${handle} 移出该队伍吗？`)) return;
    setTeamsError("");
    try {
      const res = await api.adminRemoveTeamMember(breakGlassKey || undefined, teamId, userId, {
        actor: isBreakGlassMode ? (user?.handle || "ops") : undefined,
        reason: `管理员将 @${handle} 移出队伍 #${teamId}`,
      });
      setToast(
        res.disbanded
          ? `已移出 @${handle} 并解散空队伍（审计 #${res.audit_id}）`
          : `已将 @${handle} 移出队伍（审计 #${res.audit_id}）`
      );
      setTimeout(() => setToast(""), 4500);
      await loadTeamsAndUsers(breakGlassKey || undefined);
    } catch (err) {
      setTeamsError(formatErrorMessage(err).message);
    }
  };

  useEffect(() => {
    if (principal && activeTab === "pipeline" && canRead) {
      void loadPipelineConfig(breakGlassKey || undefined);
    }
  }, [principal, activeTab, canRead, breakGlassKey, loadPipelineConfig]);

  const handleSavePipelineConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!principal || !canManagePipeline || !pipelineDraft) return;
    if (isBreakGlassMode && !pipelineActor.trim()) {
      setPipelineError("应急密钥模式下请填写操作人标识。");
      return;
    }
    if (pipelineReason.trim().length < 2) {
      setPipelineError("请填写至少 2 字的审计原因。");
      return;
    }
    setPipelineSaving(true);
    setPipelineError("");
    try {
      const res = await api.adminUpdatePipelineConfig(breakGlassKey || undefined, {
        actor: isBreakGlassMode ? pipelineActor.trim() : undefined,
        reason: pipelineReason.trim(),
        config: pipelineDraft,
      });
      setToast(`Pipeline 配置已更新至 v${res.version}（操作人：${res.actor}，审计 #${res.audit_id}）`);
      setTimeout(() => setToast(""), 5000);
      await loadPipelineConfig(breakGlassKey || undefined);
      await loadAllData(principal, breakGlassKey || undefined);
    } catch (err) {
      setPipelineError(formatErrorMessage(err).message);
    } finally {
      setPipelineSaving(false);
    }
  };

  const handleResetPipelineConfig = async () => {
    if (!principal || !canManagePipeline) return;
    if (isBreakGlassMode && !pipelineActor.trim()) {
      setPipelineError("应急密钥模式下请填写操作人标识。");
      return;
    }
    setPipelineSaving(true);
    setPipelineError("");
    try {
      const res = await api.adminResetPipelineConfig(breakGlassKey || undefined, {
        actor: isBreakGlassMode ? pipelineActor.trim() : undefined,
        reason: "恢复评审 Pipeline 默认配置",
      });
      setToast(`已恢复 Pipeline 默认配置（v${res.version}，审计 #${res.audit_id}）`);
      setTimeout(() => setToast(""), 5000);
      await loadPipelineConfig(breakGlassKey || undefined);
      await loadAllData(principal, breakGlassKey || undefined);
    } catch (err) {
      setPipelineError(formatErrorMessage(err).message);
    } finally {
      setPipelineSaving(false);
    }
  };

  const loadConnectData = useCallback(
    async (keyOverride?: string, queryOverride?: string, pageOverride?: number, pageSizeOverride?: number) => {
      const targetPage = pageOverride ?? memberPage;
      const targetSize = pageSizeOverride ?? memberPageSize;
      setConnectLoading(true);
      setConnectError("");
      try {
        const cat = await api.adminConnectCatalog(keyOverride || undefined);
        setConnectCatalog(cat);
        if (cat.configured) {
          const mem = await api.adminConnectListMembers(keyOverride || undefined, {
            q: queryOverride ?? memberSearchQuery,
            page: targetPage,
            pageSize: targetSize,
          });
          setConnectMembers(mem.members);
          setConnectMembersTotal(mem.total);
          setMemberPage(mem.page);
          setMemberPageSize(mem.pageSize);
          setMemberTotalPages(Math.max(1, mem.totalPages));
        } else {
          setConnectMembers([]);
          setConnectMembersTotal(0);
          setMemberPage(1);
          setMemberTotalPages(1);
        }
      } catch (err) {
        setConnectError(formatErrorMessage(err).message);
      } finally {
        setConnectLoading(false);
      }
    },
    [memberSearchQuery, memberPage, memberPageSize]
  );

  useEffect(() => {
    if (principal && activeTab === "connect" && canRead) {
      void loadConnectData(breakGlassKey || undefined);
    }
  }, [principal, activeTab, canRead, breakGlassKey, loadConnectData]);

  const handleSyncManifest = async () => {
    if (!principal || !canManageMembers) return;
    if (isBreakGlassMode && !memberActor.trim()) {
      setConnectError("应急密钥模式下请先填写操作人标识。");
      return;
    }
    setConnectSyncing(true);
    setConnectError("");
    try {
      const res = await api.adminConnectSyncManifest(breakGlassKey || undefined, {
        actor: isBreakGlassMode ? memberActor.trim() : undefined,
        reason: "Sync RBAC manifest to Connect",
      });
      const rp = res.report;
      setToast(
        `Connect 权限同步完成：权限 +${rp.permissions_created.length}/更新 ${rp.permissions_updated.length}，角色 +${rp.roles_created.length}/更新 ${rp.roles_updated.length}（审计 #${res.audit_id}）`
      );
      setTimeout(() => setToast(""), 5500);
      await loadConnectData(breakGlassKey || undefined);
      await loadAllData(principal, breakGlassKey || undefined);
    } catch (err) {
      setConnectError(formatErrorMessage(err).message);
    } finally {
      setConnectSyncing(false);
    }
  };

  const openAssignMemberModal = (member?: ConnectMemberRow) => {
    setMemberModalError("");
    setUserSearchQuery("");
    setUserCandidates([]);
    if (member) {
      setMemberModalEditing(member);
      setTargetIdentifier(member.username);
      setSelectedRoles(member.roles.length > 0 ? [...member.roles] : []);
    } else {
      setMemberModalEditing(null);
      setTargetIdentifier("");
      setSelectedRoles(["reviewer"]);
    }
    setMemberModalOpen(true);
  };

  const handleSearchConnectUsers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageMembers || userSearchQuery.trim().length < 2) return;
    setMemberModalError("");
    try {
      const res = await api.adminConnectSearchUsers(breakGlassKey || undefined, userSearchQuery.trim());
      setUserCandidates(res.users);
    } catch (err) {
      setMemberModalError(formatErrorMessage(err).message);
    }
  };

  const handleUpsertConnectMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!principal || !canManageMembers) return;
    const target = targetIdentifier.trim();
    if (!target) {
      setMemberModalError("请输入或选择一个 Connect 用户名 / 邮箱。");
      return;
    }
    if (isBreakGlassMode && !memberActor.trim()) {
      setMemberModalError("应急密钥模式下请填写操作人标识。");
      return;
    }
    setMemberSaving(true);
    setMemberModalError("");
    try {
      const res = await api.adminConnectUpsertMember(breakGlassKey || undefined, target, {
        actor: isBreakGlassMode ? memberActor.trim() : undefined,
        reason: memberModalEditing
          ? `调整 @${target} 平台角色为 [${selectedRoles.join(", ")}]`
          : `分配 @${target} 平台角色 [${selectedRoles.join(", ")}]`,
        roles: selectedRoles,
        extra_permissions: memberModalEditing?.extraPermissions ?? [],
        denied_permissions: memberModalEditing?.deniedPermissions ?? [],
      });
      setMemberModalOpen(false);
      setToast(`已同步 @${res.username} 的角色 [${res.appRoles.join(", ")}]（审计 #${res.audit_id}）`);
      setTimeout(() => setToast(""), 5000);
      await loadConnectData(breakGlassKey || undefined);
      await loadAllData(principal, breakGlassKey || undefined);
    } catch (err) {
      setMemberModalError(formatErrorMessage(err).message);
    } finally {
      setMemberSaving(false);
    }
  };

  const handleRemoveConnectMember = async (username: string) => {
    if (!principal || !canManageMembers) return;
    if (isBreakGlassMode && !memberActor.trim()) {
      setConnectError("应急密钥模式下请先填写操作人标识。");
      return;
    }
    if (!window.confirm(`确定移除 @${username} 在本平台的角色授权吗？`)) {
      return;
    }
    setConnectError("");
    try {
      const res = await api.adminConnectRemoveMember(breakGlassKey || undefined, username, {
        actor: isBreakGlassMode ? memberActor.trim() : undefined,
        reason: `通过后台移除 ${username} 的平台成员授权`,
      });
      setToast(`已从 Connect 移除 @${username} 的平台角色授权（审计 #${res.audit_id}）`);
      setTimeout(() => setToast(""), 5000);
      await loadConnectData(breakGlassKey || undefined);
      await loadAllData(principal, breakGlassKey || undefined);
    } catch (err) {
      setConnectError(formatErrorMessage(err).message);
    }
  };

  const openSolveOverride = (row: AdminSolveSubmission) => {
    if (!canOverride) return;
    setEditingSolve(row);
    setSolveActor(user?.handle || "");
    setSolveReason("");
    setSolveReward(row.public_reward !== null && row.public_reward !== undefined ? String(row.public_reward) : "");
    setSolveNewStatus(row.status || "");
    setOverrideError("");
  };

  const submitSolveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSolve || !principal) return;
    if (isBreakGlassMode && !solveActor.trim()) {
      setOverrideError("应急密钥模式下请填写操作人标识。");
      return;
    }
    if (solveReason.trim().length < 2) {
      setOverrideError("请填写至少 2 字的审计原因。");
      return;
    }
    const payload: { actor?: string; reason: string; public_reward?: number; status?: string } = {
      reason: solveReason.trim(),
    };
    if (isBreakGlassMode) {
      payload.actor = solveActor.trim();
    }
    if (solveReward.trim() !== "") {
      const num = Number(solveReward);
      if (Number.isNaN(num) || num < 0 || num > 100) {
        setOverrideError("public_reward 须为 0–100 之间的数字。");
        return;
      }
      payload.public_reward = num;
    }
    if (solveNewStatus.trim() !== "") {
      payload.status = solveNewStatus.trim();
    }

    setOverrideSubmitting(true);
    setOverrideError("");
    try {
      const res = await api.adminOverrideSolveSubmission(breakGlassKey || undefined, editingSolve.id, payload);
      setEditingSolve(null);
      setToast(`已覆写解题提交 #${res.submission_id}（操作人：${res.actor}，审计 #${res.audit_id}）`);
      setTimeout(() => setToast(""), 4500);
      await loadAllData(principal, breakGlassKey || undefined);
    } catch (err) {
      const parsed = formatErrorMessage(err);
      setOverrideError(parsed.message);
    } finally {
      setOverrideSubmitting(false);
    }
  };

  const openAuthorOverride = (row: AdminAuthorSubmission) => {
    if (!canOverride) return;
    setEditingAuthor(row);
    setAuthorActor(user?.handle || "");
    setAuthorReason("");
    setAuthorScore(row.score !== null && row.score !== undefined ? String(row.score) : "");
    setAuthorGrade(row.grade || "");
    setAuthorPassed(row.passed === true ? "true" : row.passed === false ? "false" : "unchanged");
    setOverrideError("");
  };

  const submitAuthorOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAuthor || !principal) return;
    if (isBreakGlassMode && !authorActor.trim()) {
      setOverrideError("应急密钥模式下请填写操作人标识。");
      return;
    }
    if (authorReason.trim().length < 2) {
      setOverrideError("请填写至少 2 字的审计原因。");
      return;
    }
    const payload: { actor?: string; reason: string; score?: number; grade?: string; passed?: boolean } = {
      reason: authorReason.trim(),
    };
    if (isBreakGlassMode) {
      payload.actor = authorActor.trim();
    }
    if (authorScore.trim() !== "") {
      const num = Number(authorScore);
      if (Number.isNaN(num) || num < 0 || num > 100) {
        setOverrideError("score 须为 0–100 之间的数字。");
        return;
      }
      payload.score = num;
    }
    if (authorGrade.trim() !== "") {
      payload.grade = authorGrade.trim().toUpperCase();
    }
    if (authorPassed === "true") payload.passed = true;
    if (authorPassed === "false") payload.passed = false;

    setOverrideSubmitting(true);
    setOverrideError("");
    try {
      const res = await api.adminOverrideAuthorSubmission(breakGlassKey || undefined, editingAuthor.id, payload);
      setEditingAuthor(null);
      setToast(`已覆写出题提交 #${res.package_id}（操作人：${res.actor}，审计 #${res.audit_id}）`);
      setTimeout(() => setToast(""), 4500);
      await loadAllData(principal, breakGlassKey || undefined);
    } catch (err) {
      const parsed = formatErrorMessage(err);
      setOverrideError(parsed.message);
    } finally {
      setOverrideSubmitting(false);
    }
  };

  const adminLoginSep = oidcLoginUrl.includes("?") ? "&" : "?";
  const adminConsentParams = `&agree_terms=1&major_outcome_opt_in=0&agreement_version=${AGREEMENT_VERSION}`;
  const adminGithubHref = `${oidcLoginUrl}${adminLoginSep}provider=github&next=/admin${adminConsentParams}`;
  const adminAnnealingHref = `${oidcLoginUrl}${adminLoginSep}provider=annealing&next=/admin${adminConsentParams}`;
  const adminTashanHref = `${oidcLoginUrl}${adminLoginSep}provider=tashan&next=/admin${adminConsentParams}`;

  // Loading / Unauthenticated / Unauthorized gate
  if (!principal) {
    return (
      <section className="sw-view-in mx-auto max-w-[560px] space-y-6 pt-4">
        <div className="space-y-2 text-center">
          <div className="inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-[11px] font-medium" style={{ backgroundColor: "var(--sw-gold-soft)", color: "var(--sw-gold)" }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--sw-gold)" }} />
            <span>受控评测后台 · 权限校验</span>
          </div>
          <h1 className="sw-serif text-[28px] font-medium tracking-[0.04em]" style={{ color: "var(--sw-ink)" }}>
            星语 · 后台管理控制台
          </h1>
          <p className="text-[13px] leading-relaxed" style={{ color: "var(--sw-muted)" }}>
            复用统一身份角色与细粒度权限，保障评测提交复核与审计记录可追溯
          </p>
        </div>

        <div className="sw-bento space-y-5 p-7 sm:p-8">
          {authLoading ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <span
                className="star-pulse h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: "var(--sw-gold)" }}
              />
              <span className="text-[13px]" style={{ color: "var(--sw-muted)" }}>
                正在校验后台管理权限...
              </span>
            </div>
          ) : authStatus === 401 || !user ? (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <h2 className="sw-serif text-[18px] font-medium" style={{ color: "var(--sw-ink)" }}>
                  请先登录 / 注册管理员账号
                </h2>
                <p className="text-[13px] leading-relaxed" style={{ color: "var(--sw-muted)" }}>
                  后台权限直接由统一身份系统的应用角色与细粒度权限（<code className="sw-mono text-[12px]">admin:read</code> /{" "}
                  <code className="sw-mono text-[12px]">admin:override</code> /{" "}
                  <code className="sw-mono text-[12px]">admin:audit:read</code>）实时驱动。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {oidcEnabled ? (
                  <>
                    <a
                      href={adminTashanHref}
                      onClick={(e) => {
                        if (!adminLegalAgreed) {
                          e.preventDefault();
                          setAdminLegalError(true);
                        }
                      }}
                      className="sw-btn-primary"
                    >
                      <IconTashanLogo size={15} />
                      <span>他山认证登录 / 注册</span>
                    </a>
                    <a
                      href={adminAnnealingHref}
                      onClick={(e) => {
                        if (!adminLegalAgreed) {
                          e.preventDefault();
                          setAdminLegalError(true);
                        }
                      }}
                      className="sw-btn-primary"
                    >
                      <IconAnnealingLogo size={15} />
                      <span>退火账号登录 / 注册</span>
                    </a>
                    <a
                      href={adminGithubHref}
                      onClick={(e) => {
                        if (!adminLegalAgreed) {
                          e.preventDefault();
                          setAdminLegalError(true);
                        }
                      }}
                      className="sw-btn-glass"
                      style={{
                        backgroundColor: "rgba(255, 255, 255, 0.04)",
                        color: "rgba(255, 255, 255, 0.56)",
                        borderColor: "rgba(255, 255, 255, 0.08)",
                      }}
                    >
                      <IconGitHubLogo size={14} />
                      <span>GitHub 认证登录</span>
                    </a>
                  </>
                ) : (
                  <button type="button" onClick={onOpenAccount} className="sw-btn-primary">
                    <IconShieldCheck size={14} />
                    <span>登录管理员账号</span>
                  </button>
                )}
                <button type="button" onClick={() => void verifyAccess()} className="sw-btn-glass">
                  重新校验
                </button>
                <button type="button" onClick={onBack} className="sw-btn-glass">
                  返回主站
                </button>
              </div>
              {oidcEnabled && (
                <LegalConsentBox
                  agreed={adminLegalAgreed}
                  onAgreedChange={(next) => {
                    setAdminLegalAgreed(next);
                    if (next) setAdminLegalError(false);
                  }}
                  showError={adminLegalError}
                />
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <h2 className="sw-serif text-[18px] font-medium" style={{ color: "var(--sw-danger)" }}>
                  当前账号暂无后台管理权限
                </h2>
                <p className="text-[13px] leading-relaxed" style={{ color: "var(--sw-muted)" }}>
                  已登录账号 <span className="sw-mono font-medium" style={{ color: "var(--sw-ink)" }}>@{user.handle}</span>
                  {user.connect?.app_roles && user.connect.app_roles.length > 0
                    ? `（当前角色：${user.connect.app_roles.join(", ")}）`
                    : "（未分配后台管理角色）"}
                  。请联系管理员为其授予 <code className="sw-mono text-[12px]">admin</code> /{" "}
                  <code className="sw-mono text-[12px]">owner</code> 角色或{" "}
                  <code className="sw-mono text-[12px]">admin:read</code> 权限。
                </p>
              </div>
              {authError && (
                <div
                  className="rounded-2xl px-4 py-3 text-xs leading-relaxed"
                  style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
                >
                  {authError}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {user.connect?.issuer && (
                  <a
                    href={user.connect.issuer}
                    target="_blank"
                    rel="noreferrer"
                    className="sw-btn-primary"
                  >
                    打开 Connect 权限台
                  </a>
                )}
                <button type="button" onClick={() => void verifyAccess()} className="sw-btn-glass">
                  已授权，重新校验
                </button>
                <button type="button" onClick={onBack} className="sw-btn-glass">
                  返回主站
                </button>
              </div>
            </div>
          )}

          {/* Optional collapsed Break-Glass fallback (only when enabled on backend) */}
          {!authLoading && breakGlassEnabled && (
            <div className="border-t pt-4" style={{ borderColor: "var(--sw-divider)" }}>
              <button
                type="button"
                onClick={() => setShowBreakGlassForm((v) => !v)}
                className="text-xs transition-opacity hover:opacity-80"
                style={{ color: "var(--sw-dim)" }}
              >
                {showBreakGlassForm ? "收起应急密钥入口 ↑" : "运维应急入口（Break-Glass X-Admin-Key）›"}
              </button>

              {showBreakGlassForm && (
                <form onSubmit={handleBreakGlassSubmit} className="mt-3.5 space-y-3">
                  <div className="flex gap-2">
                    <input
                      type={showKey ? "text" : "password"}
                      value={breakGlassInput}
                      onChange={(e) => setBreakGlassInput(e.target.value)}
                      placeholder="输入应急 X-Admin-Key"
                      autoComplete="off"
                      className="sw-input sw-mono w-full"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((s) => !s)}
                      className="sw-btn-glass shrink-0 !rounded-xl !px-3.5"
                    >
                      {showKey ? "隐藏" : "显示"}
                    </button>
                  </div>
                  {authError && authStatus !== 403 && (
                    <div
                      className="rounded-xl px-3.5 py-2 text-xs"
                      style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
                    >
                      {authError}
                    </div>
                  )}
                  <div className="flex justify-end">
                    <button type="submit" className="sw-btn-primary !py-2 !px-5 text-xs">
                      使用应急密钥进入
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
          <PoweredByCorner />
        </div>
      </section>
    );
  }

  return (
    <section className="sw-view-in space-y-6">
      {/* Editorial Console Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium"
              style={{
                backgroundColor: isBreakGlassMode ? "var(--sw-warn-soft)" : "var(--sw-ok-soft)",
                color: isBreakGlassMode ? "var(--sw-warn)" : "var(--sw-ok)",
              }}
            >
              <IconCheck size={11} />
              <span>
                {authViaLabel(principal.auth_via)} · @{principal.actor}
              </span>
            </span>
            {principal.app_roles.map((r) => (
              <span
                key={r}
                className="sw-mono rounded-full px-2.5 py-0.5 text-[11px]"
                style={{ backgroundColor: "var(--sw-gold-soft)", color: "var(--sw-gold)" }}
              >
                role:{r}
              </span>
            ))}
            {!canOverride && (
              <span
                className="rounded-full px-2.5 py-0.5 text-[11px]"
                style={{ backgroundColor: "var(--sw-glass-bg)", color: "var(--sw-muted)" }}
              >
                只读审核
              </span>
            )}
          </div>
          <h1 className="sw-serif text-[26px] font-medium tracking-[0.04em] sm:text-[30px]" style={{ color: "var(--sw-ink)" }}>
            后台管理控制台
          </h1>
          <p className="text-[13px]" style={{ color: "var(--sw-muted)" }}>
            统一管理解题/出题提交评测、人工复核覆写、不可篡改审计日志与平台成员角色授权
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/docs"
            target="_blank"
            rel="noreferrer"
            className="sw-btn-glass"
          >
            Swagger API 文档 ↗
          </a>
          <button
            type="button"
            disabled={dataLoading}
            onClick={() => void loadAllData(principal, breakGlassKey || undefined)}
            className="sw-btn-glass"
          >
            {dataLoading ? "刷新中..." : "刷新数据"}
          </button>
          {isBreakGlassMode && (
            <button
              type="button"
              onClick={() => {
                clearBreakGlass();
                void verifyAccess();
              }}
              className="sw-btn-danger"
            >
              退出应急密钥
            </button>
          )}
        </div>
      </div>

      {/* Online Evaluation GitHub Repositories Banner */}
      <div
        className="sw-bento p-5 sm:p-6"
        style={{
          borderColor: "rgba(214, 179, 106, 0.35)",
          background:
            "linear-gradient(135deg, rgba(214, 179, 106, 0.08) 0%, rgba(16, 22, 34, 0.65) 100%)",
        }}
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="sw-mono inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{ backgroundColor: "var(--sw-gold-soft)", color: "var(--sw-gold)" }}
              >
                GitHub · CI/CD 自动部署
              </span>
              <h2 className="text-[15px] font-medium" style={{ color: "var(--sw-ink)" }}>
                线上评测服务 GitHub 仓库
              </h2>
            </div>
            <p className="text-[13px] leading-relaxed" style={{ color: "var(--sw-ink)" }}>
              管理员可以通过这两个仓库的 PR 和合并，来改变线上已运行的评测服务
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:min-w-[500px]">
            <a
              href="https://github.com/AnnealingGroup/gaia-review"
              target="_blank"
              rel="noreferrer"
              className="sw-panel group flex items-center justify-between gap-3 px-4 py-3 transition-all hover:opacity-95"
              style={{ borderColor: "rgba(214, 179, 106, 0.28)" }}
            >
              <div className="min-w-0">
                <div className="sw-mono truncate text-[13px] font-medium" style={{ color: "var(--sw-gold)" }}>
                  AnnealingGroup/gaia-review
                </div>
                <div className="mt-0.5 text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                  评测 Pipeline 仓库（Review &amp; Verifier）
                </div>
              </div>
              <span className="sw-mono shrink-0 text-[12px]" style={{ color: "var(--sw-gold)" }}>
                GitHub ↗
              </span>
            </a>

            <a
              href="https://github.com/AnnealingGroup/gaia-official-question"
              target="_blank"
              rel="noreferrer"
              className="sw-panel group flex items-center justify-between gap-3 px-4 py-3 transition-all hover:opacity-95"
              style={{ borderColor: "rgba(214, 179, 106, 0.28)" }}
            >
              <div className="min-w-0">
                <div className="sw-mono truncate text-[13px] font-medium" style={{ color: "var(--sw-gold)" }}>
                  AnnealingGroup/gaia-official-question
                </div>
                <div className="mt-0.5 text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                  官方题目仓库（Official Questions）
                </div>
              </div>
              <span className="sw-mono shrink-0 text-[12px]" style={{ color: "var(--sw-gold)" }}>
                GitHub ↗
              </span>
            </a>
          </div>
        </div>
      </div>

      {/* Toast Banner */}
      {toast && (
        <div
          className="sw-bento flex items-center justify-between gap-3 !rounded-2xl px-4 py-3 text-[12.5px] font-medium"
          style={{ backgroundColor: "var(--sw-ok-soft)", color: "var(--sw-ok)", boxShadow: "none" }}
        >
          <span className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--sw-ok)" }} />
            <span>{toast}</span>
          </span>
          <button
            type="button"
            onClick={() => setToast("")}
            aria-label="关闭提示"
            className="rounded-full p-1 transition-opacity hover:opacity-70"
          >
            <IconX size={14} />
          </button>
        </div>
      )}

      {dataError && (
        <div
          className="rounded-2xl px-4 py-3 text-[12.5px]"
          style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
        >
          {dataError}
        </div>
      )}

      {/* Overview KPI Bento Grid */}
      {canRead && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sw-bento p-5">
              <div className="flex items-center justify-between text-[12px]" style={{ color: "var(--sw-dim)" }}>
                <span>解题提交总数</span>
                {(overview?.recent_24h_solves ?? 0) > 0 && (
                  <span className="sw-mono rounded-full px-2 py-0.5 text-[10.5px]" style={{ backgroundColor: "var(--sw-ok-soft)", color: "var(--sw-ok)" }}>
                    24h +{overview?.recent_24h_solves}
                  </span>
                )}
              </div>
              <div className="sw-mono mt-2 text-[30px] font-medium leading-none tracking-tight" style={{ color: "var(--sw-ink)" }}>
                {overview?.solve_submissions_total ?? "—"}
              </div>
              <div className="sw-mono mt-2 text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                已出分 {overview?.solve_scored_total ?? 0} · 均分 {toScore100(overview?.solve_avg_reward).toFixed(1)} · 最高 {toScore100(overview?.solve_max_reward).toFixed(1)} / 100
              </div>
            </div>

            <div className="sw-bento p-5">
              <div className="flex items-center justify-between text-[12px]" style={{ color: "var(--sw-dim)" }}>
                <span>出题提交总数</span>
                {(overview?.recent_24h_authors ?? 0) > 0 && (
                  <span className="sw-mono rounded-full px-2 py-0.5 text-[10.5px]" style={{ backgroundColor: "var(--sw-ok-soft)", color: "var(--sw-ok)" }}>
                    24h +{overview?.recent_24h_authors}
                  </span>
                )}
              </div>
              <div className="sw-mono mt-2 text-[30px] font-medium leading-none tracking-tight" style={{ color: "var(--sw-ink)" }}>
                {overview?.author_submissions_total ?? "—"}
              </div>
              <div className="sw-mono mt-2 text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                通过 {overview?.author_passed_total ?? 0}
                {(overview?.author_pending_review_total ?? 0) > 0
                  ? ` · 待复核 ${overview?.author_pending_review_total}`
                  : ""}
                {" · "}均分 {(overview?.author_avg_score ?? 0).toFixed(1)}
              </div>
            </div>

            <div className="sw-bento p-5">
              <div className="text-[12px]" style={{ color: "var(--sw-dim)" }}>
                参赛账号 / 队伍
              </div>
              <div className="sw-mono mt-2 text-[30px] font-medium leading-none tracking-tight" style={{ color: "var(--sw-ink)" }}>
                {overview?.users_total ?? "—"}
                <span className="ml-2 text-[16px] font-normal" style={{ color: "var(--sw-gold)" }}>
                  / {overview?.teams_total ?? 0} 队
                </span>
              </div>
              <div className="mt-2 text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                活跃赛道 {Object.keys(overview?.solve_by_track ?? {}).length} · Pipeline v{overview?.pipeline_config_version ?? 0}
              </div>
            </div>

            <div className="sw-bento p-5">
              <div className="text-[12px]" style={{ color: "var(--sw-dim)" }}>
                审计日志总数
              </div>
              <div className="sw-mono mt-2 text-[30px] font-medium leading-none tracking-tight" style={{ color: "var(--sw-gold)" }}>
                {overview?.audit_logs_total ?? "—"}
              </div>
              <div className="mt-2 text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                改分 / Pipeline / 权限变更留痕
              </div>
            </div>
          </div>

          {/* Track & Grade Analytics Breakdown */}
          {overview && (Object.keys(overview.solve_by_track ?? {}).length > 0 || (overview.author_submissions_total ?? 0) > 0) && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="sw-bento p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-medium" style={{ color: "var(--sw-ink)" }}>
                    各赛道提交与得分分布（百分制）
                  </span>
                  <span className="sw-mono text-[11px]" style={{ color: "var(--sw-dim)" }}>
                    Score / 100
                  </span>
                </div>
                <div className="space-y-2.5">
                  {Object.entries(overview.solve_by_track ?? {}).map(([trackName, stat]) => {
                    const avg100 = toScore100(stat.avg_reward);
                    const best100 = toScore100(stat.best_reward);
                    const pct = Math.min(100, Math.max(best100 > 0 ? 4 : 0, best100));
                    return (
                      <div key={trackName} className="space-y-1">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="sw-mono font-medium" style={{ color: "var(--sw-ink)" }}>
                            {trackName}
                          </span>
                          <span className="sw-mono" style={{ color: "var(--sw-muted)" }}>
                            {stat.total} 次 · 均 {avg100.toFixed(1)} · 最高 {best100.toFixed(1)} / 100
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--sw-glass-bg)" }}>
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${pct}%`, backgroundColor: "var(--sw-gold)" }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="sw-bento p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-medium" style={{ color: "var(--sw-ink)" }}>
                    出题审核等级分布（S / A / B / C / D）
                  </span>
                  <span className="sw-mono text-[11px]" style={{ color: "var(--sw-dim)" }}>
                    L0–L5 Grades
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {(["S", "A", "B", "C", "D"] as const).map((g) => {
                    const cnt = overview.author_by_grade?.[g] ?? 0;
                    const accent =
                      g === "S" || g === "A"
                        ? "var(--sw-ok)"
                        : g === "B" || g === "C"
                          ? "var(--sw-gold)"
                          : "var(--sw-muted)";
                    return (
                      <div
                        key={g}
                        className="sw-panel p-3 text-center"
                      >
                        <div className="sw-mono text-[11px]" style={{ color: "var(--sw-dim)" }}>
                          Grade {g}
                        </div>
                        <div className="sw-mono mt-1 text-[20px] font-medium" style={{ color: accent }}>
                          {cnt}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {(overview.author_pending_review_total ?? 0) > 0 && (
                  <div className="sw-mono text-[11px]" style={{ color: "var(--sw-dim)" }}>
                    另有 {overview.author_pending_review_total} 条待复核（评审中，不计入 D 等级与均分）
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Table / Workspace Bento Card */}
      <div className="sw-bento space-y-5 p-5 sm:p-7">
        <div className="flex flex-col gap-3.5">
          {/* Row 1: Apple Segmented Control (strictly single-line) */}
          <div className="flex items-center">
            <div className="sw-segmented">
              {(
                [
                  ...(canRead
                    ? [
                        { id: "submissions" as AdminTab, label: `解题提交 (${solveTotal})` },
                        { id: "author" as AdminTab, label: `出题提交 (${authorTotal})` },
                        { id: "reviews" as AdminTab, label: "Review 与仲裁" },
                        { id: "teams" as AdminTab, label: `队伍与用户 (${overview?.teams_total ?? teamsTotal})` },
                        { id: "pipeline" as AdminTab, label: "Pipeline 配置" },
                        { id: "assets" as AdminTab, label: "资产发布管控" },
                        { id: "api-docs" as AdminTab, label: "API 文档" },
                      ]
                    : []),
                  ...(canViewAudit ? [{ id: "audit" as AdminTab, label: `审计日志 (${auditTotal})` }] : []),
                  ...(canRead ? [{ id: "connect" as AdminTab, label: "权限与成员" }] : []),
                ]
              ).map((t) => {
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`sw-seg-btn ${active ? "active" : ""}`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 2: Dedicated Filter & Export Toolbar */}
          {activeTab === "submissions" && canRead && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={solveQueryFilter}
                  onChange={(e) => setSolveQueryFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void loadSolveOnly(1);
                    }
                  }}
                  placeholder="搜索 ID / 用户 / 模型"
                  className="sw-input w-48 !py-1.5"
                />
                <input
                  type="text"
                  value={solveTrackFilter}
                  onChange={(e) => setSolveTrackFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void loadSolveOnly(1);
                    }
                  }}
                  placeholder="筛选赛道 (track)"
                  className="sw-input w-36 !py-1.5"
                />
                <input
                  type="text"
                  value={solveStatusFilter}
                  onChange={(e) => setSolveStatusFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void loadSolveOnly(1);
                    }
                  }}
                  placeholder="筛选状态 (status)"
                  className="sw-input w-32 !py-1.5"
                />
                <button
                  type="button"
                  onClick={() => void loadSolveOnly(1)}
                  className="sw-btn-sm !py-1.5 !px-4"
                >
                  查询
                </button>
              </div>
              <button
                type="button"
                disabled={exportingDataset === "submissions"}
                onClick={() => void handleExportDataset("submissions")}
                className="sw-btn-glass shrink-0 !py-1.5 !px-3.5 text-xs"
              >
                {exportingDataset === "submissions" ? "导出中..." : "导出 CSV"}
              </button>
            </div>
          )}

          {activeTab === "author" && canRead && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={authorQueryFilter}
                  onChange={(e) => setAuthorQueryFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void loadAuthorOnly(1);
                    }
                  }}
                  placeholder="搜索题目 / Slug / 用户"
                  className="sw-input w-48 !py-1.5"
                />
                <input
                  type="text"
                  value={authorStatusFilter}
                  onChange={(e) => setAuthorStatusFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void loadAuthorOnly(1);
                    }
                  }}
                  placeholder="筛选状态 (status)"
                  className="sw-input w-32 !py-1.5"
                />
                <input
                  type="text"
                  value={authorGradeFilter}
                  onChange={(e) => setAuthorGradeFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void loadAuthorOnly(1);
                    }
                  }}
                  placeholder="等级 (S/A/B/C/D/待复核)"
                  className="sw-input w-28 !py-1.5"
                />
                <button
                  type="button"
                  onClick={() => void loadAuthorOnly(1)}
                  className="sw-btn-sm !py-1.5 !px-4"
                >
                  查询
                </button>
              </div>
              <button
                type="button"
                disabled={exportingDataset === "author"}
                onClick={() => void handleExportDataset("author")}
                className="sw-btn-glass shrink-0 !py-1.5 !px-3.5 text-xs"
              >
                {exportingDataset === "author" ? "导出中..." : "导出 CSV"}
              </button>
            </div>
          )}

          {activeTab === "audit" && canViewAudit && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={auditQueryFilter}
                  onChange={(e) => setAuditQueryFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void loadAuditOnly(1);
                    }
                  }}
                  placeholder="搜索操作人 / 动作 / 原因"
                  className="sw-input w-56 !py-1.5"
                />
                <button
                  type="button"
                  onClick={() => void loadAuditOnly(1)}
                  className="sw-btn-sm !py-1.5 !px-4"
                >
                  查询
                </button>
              </div>
              <button
                type="button"
                disabled={exportingDataset === "audit"}
                onClick={() => void handleExportDataset("audit")}
                className="sw-btn-glass shrink-0 !py-1.5 !px-3.5 text-xs"
              >
                {exportingDataset === "audit" ? "导出中..." : "导出 CSV"}
              </button>
            </div>
          )}
        </div>

        {/* Solve Submissions Table */}
        {activeTab === "submissions" && canRead && (
          <div className="overflow-x-auto">
            <table className="sw-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>提交者</th>
                  <th>赛道 / 模型</th>
                  <th>状态</th>
                  <th>得分</th>
                  <th>提交时间</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {solveRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="!py-10 text-center" style={{ color: "var(--sw-dim)" }}>
                      暂无匹配记录
                    </td>
                  </tr>
                ) : (
                  solveRows.map((row) => {
                    const badge = statusBadgeStyle(row.status);
                    return (
                      <tr key={row.id}>
                        <td className="sw-mono font-medium">#{row.id}</td>
                        <td>
                          <div className="font-medium">
                            {row.user_handle ? `@${row.user_handle}` : `uid:${row.user_id}`}
                          </div>
                          {row.user_display_name && (
                            <div className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                              {row.user_display_name}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="font-medium">{row.track}</div>
                          {(row.model_name || row.agent_harness || row.competition) && (
                            <div className="sw-mono mt-0.5 text-[11px]" style={{ color: "var(--sw-dim)" }}>
                              {[row.model_name, row.agent_harness, row.competition].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </td>
                        <td>
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                            style={{ backgroundColor: badge.bg, color: badge.color }}
                          >
                            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: badge.dot }} />
                            <span>{row.status}</span>
                          </span>
                          {row.zero_reason && (
                            <div className="mt-1 max-w-[200px] truncate text-[11px]" style={{ color: "var(--sw-warn)" }}>
                              {row.zero_reason}
                            </div>
                          )}
                        </td>
                        <td className="sw-mono font-medium">
                          {row.public_reward !== null && row.public_reward !== undefined ? (
                            <span title={`原始 reward: ${row.public_reward.toFixed(4)}（0–1 制，×100 为百分制得分）`}>
                              {toScore100(row.public_reward).toFixed(2)}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="sw-mono text-[11.5px]" style={{ color: "var(--sw-dim)" }}>
                          {formatTime(row.created_at)}
                        </td>
                        <td className="text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={solveDetailLoading}
                              onClick={() => void handleOpenSolveDetail(row.id)}
                              className="sw-btn-sm"
                            >
                              详情
                            </button>
                            {canOverride ? (
                              <button
                                type="button"
                                onClick={() => openSolveOverride(row)}
                                className="sw-btn-sm"
                              >
                                覆写
                              </button>
                            ) : (
                              <span className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                                只读
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            <PaginationBar
              page={solvePage}
              totalPages={solveTotalPages}
              total={solveTotal}
              pageSize={solvePageSize}
              loading={dataLoading}
              onPageChange={(p) => void loadSolveOnly(p)}
              onPageSizeChange={(sz) => void loadSolveOnly(1, sz)}
            />
          </div>
        )}

        {/* Author Submissions Table */}
        {activeTab === "author" && canRead && (
          <div className="overflow-x-auto">
            <table className="sw-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>题目 / Slug</th>
                  <th>目标赛道</th>
                  <th>状态</th>
                  <th>分数 / 等级</th>
                  <th>提交时间</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {authorRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="!py-10 text-center" style={{ color: "var(--sw-dim)" }}>
                      暂无匹配记录
                    </td>
                  </tr>
                ) : (
                  authorRows.map((row) => {
                    const pendingReview = row.pending_review === true || row.grade === "待复核";
                    const badge = statusBadgeStyle(pendingReview ? "REVIEWING" : row.status);
                    return (
                      <tr key={row.id}>
                        <td className="sw-mono font-medium">#{row.id}</td>
                        <td>
                          <div className="font-medium">{row.title}</div>
                          <div className="sw-mono mt-0.5 text-[11px]" style={{ color: "var(--sw-dim)" }}>
                            {row.task_slug} · {row.user_handle ? `@${row.user_handle}` : `uid:${row.user_id}`}
                          </div>
                        </td>
                        <td style={{ color: "var(--sw-muted)" }}>{row.target_track}</td>
                        <td>
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                            style={{ backgroundColor: badge.bg, color: badge.color }}
                          >
                            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: badge.dot }} />
                            <span>{row.review_label || (pendingReview ? "待复核" : row.status)}</span>
                          </span>
                        </td>
                        <td className="sw-mono font-medium">
                          {pendingReview ? (
                            <span style={{ color: "var(--sw-gold)" }}>{row.review_label || "待复核"}</span>
                          ) : (
                            <>
                              {row.score !== null && row.score !== undefined ? row.score.toFixed(1) : "—"}
                              {row.grade ? ` (${row.grade})` : ""}
                              {row.passed === true ? (
                                <span className="ml-1" style={{ color: "var(--sw-ok)" }}>
                                  ✓
                                </span>
                              ) : row.passed === false ? (
                                <span className="ml-1" style={{ color: "var(--sw-danger)" }}>
                                  ✗
                                </span>
                              ) : null}
                            </>
                          )}
                        </td>
                        <td className="sw-mono text-[11.5px]" style={{ color: "var(--sw-dim)" }}>
                          {formatTime(row.created_at)}
                        </td>
                        <td className="text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInspectingAuthor(row)}
                              className="sw-btn-sm"
                            >
                              详情
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownloadAuthorPkg(row)}
                              className="sw-btn-sm"
                            >
                              下载
                            </button>
                            {canOverride ? (
                              <>
                                <button
                                  type="button"
                                  disabled={authorRerunningId === row.id}
                                  onClick={() => void handleRerunAuthor(row)}
                                  className="sw-btn-sm"
                                >
                                  {authorRerunningId === row.id ? "排队中" : "重评"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openAuthorOverride(row)}
                                  className="sw-btn-sm"
                                >
                                  覆写
                                </button>
                              </>
                            ) : (
                              <span className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                                只读
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            <PaginationBar
              page={authorPage}
              totalPages={authorTotalPages}
              total={authorTotal}
              pageSize={authorPageSize}
              loading={dataLoading}
              onPageChange={(p) => void loadAuthorOnly(p)}
              onPageSizeChange={(sz) => void loadAuthorOnly(1, sz)}
            />
          </div>
        )}

        {/* Teams & Users Management Tab */}
        {activeTab === "teams" && canRead && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1.5 rounded-xl p-1" style={{ backgroundColor: "var(--sw-glass-bg)" }}>
                <button
                  type="button"
                  onClick={() => setTeamsSubTab("teams")}
                  className="rounded-lg px-3 py-1 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: teamsSubTab === "teams" ? "var(--sw-gold-soft)" : "transparent",
                    color: teamsSubTab === "teams" ? "var(--sw-gold)" : "var(--sw-muted)",
                  }}
                >
                  报名队伍 ({teamsTotal})
                </button>
                <button
                  type="button"
                  onClick={() => setTeamsSubTab("users")}
                  className="rounded-lg px-3 py-1 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: teamsSubTab === "users" ? "var(--sw-gold-soft)" : "transparent",
                    color: teamsSubTab === "users" ? "var(--sw-gold)" : "var(--sw-muted)",
                  }}
                >
                  参赛用户与协议 ({usersTotal})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {teamsSubTab === "teams" ? (
                  <>
                    <input
                      type="text"
                      value={teamsQueryFilter}
                      onChange={(e) => setTeamsQueryFilter(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void loadTeamsAndUsers(breakGlassKey || undefined, { teamsPage: 1, teamsQ: teamsQueryFilter });
                        }
                      }}
                      placeholder="搜索队名 / 邀请码 / 成员"
                      className="sw-input w-48 !py-1.5"
                    />
                    <button
                      type="button"
                      onClick={() => void loadTeamsAndUsers(breakGlassKey || undefined, { teamsPage: 1, teamsQ: teamsQueryFilter })}
                      className="sw-btn-sm !py-1.5 !px-3.5"
                    >
                      查询
                    </button>
                    <button
                      type="button"
                      disabled={exportingDataset === "teams"}
                      onClick={() => void handleExportDataset("teams")}
                      className="sw-btn-glass !py-1.5 !px-3 text-xs"
                    >
                      {exportingDataset === "teams" ? "导出中..." : "导出队伍 CSV"}
                    </button>
                  </>
                ) : (
                  <>
                    <input
                      type="text"
                      value={usersQueryFilter}
                      onChange={(e) => setUsersQueryFilter(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void loadTeamsAndUsers(breakGlassKey || undefined, { usersPage: 1, usersQ: usersQueryFilter });
                        }
                      }}
                      placeholder="搜索账号 / 昵称 / 邮箱"
                      className="sw-input w-48 !py-1.5"
                    />
                    <button
                      type="button"
                      onClick={() => void loadTeamsAndUsers(breakGlassKey || undefined, { usersPage: 1, usersQ: usersQueryFilter })}
                      className="sw-btn-sm !py-1.5 !px-3.5"
                    >
                      查询
                    </button>
                    <button
                      type="button"
                      disabled={exportingDataset === "users"}
                      onClick={() => void handleExportDataset("users")}
                      className="sw-btn-glass !py-1.5 !px-3 text-xs"
                    >
                      {exportingDataset === "users" ? "导出中..." : "导出用户 CSV"}
                    </button>
                  </>
                )}
              </div>
            </div>

            {teamsError && (
              <div
                className="rounded-xl px-4 py-2.5 text-xs"
                style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
              >
                {teamsError}
              </div>
            )}

            {teamsSubTab === "teams" ? (
              <div className="overflow-x-auto">
                <table className="sw-table">
                  <thead>
                    <tr>
                      <th>队伍 / 邀请码</th>
                      <th>成员（同队共享成绩）</th>
                      <th>选报赛道</th>
                      <th>全队提交 / 最高分</th>
                      <th className="text-right">成员调整</th>
                    </tr>
                  </thead>
                  <tbody>
                    {teamRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="!py-10 text-center" style={{ color: "var(--sw-dim)" }}>
                          暂无报名队伍记录
                        </td>
                      </tr>
                    ) : (
                      teamRows.map((tm) => (
                        <tr key={tm.id}>
                          <td>
                            <div className="font-medium">{tm.name}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: "var(--sw-dim)" }}>
                              {tm.affiliation && <span>{tm.affiliation}</span>}
                              {tm.invite_code && (
                                <button
                                  type="button"
                                  title="点击复制邀请码"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(tm.invite_code || "");
                                    setToast(`已复制邀请码 ${tm.invite_code}`);
                                    setTimeout(() => setToast(""), 2500);
                                  }}
                                  className="sw-mono rounded px-1.5 py-0.5 text-[10.5px]"
                                  style={{ backgroundColor: "var(--sw-gold-soft)", color: "var(--sw-gold)" }}
                                >
                                  {tm.invite_code}
                                </button>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="flex flex-wrap gap-1.5">
                              {tm.members.map((m) => (
                                <span
                                  key={m.user_id}
                                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px]"
                                  style={{
                                    backgroundColor: m.role === "captain" ? "var(--sw-gold-soft)" : "var(--sw-glass-bg)",
                                    color: m.role === "captain" ? "var(--sw-gold)" : "var(--sw-ink)",
                                  }}
                                >
                                  <span className="sw-mono">@{m.handle}</span>
                                  {m.role === "captain" && <span className="text-[10px]">队长</span>}
                                  {canOverride && (
                                    <button
                                      type="button"
                                      title="移出队伍"
                                      onClick={() => void handleAdminRemoveTeamMember(tm.id, m.user_id, m.handle)}
                                      className="ml-0.5 opacity-60 hover:opacity-100"
                                    >
                                      ×
                                    </button>
                                  )}
                                </span>
                              ))}
                            </div>
                            {tm.members_note && (
                              <div className="mt-1 text-[11px]" style={{ color: "var(--sw-dim)" }}>
                                备注：{tm.members_note}
                              </div>
                            )}
                          </td>
                          <td>
                            <div className="flex flex-wrap gap-1">
                              {tm.selected_track_labels_zh.map((lbl) => (
                                <span
                                  key={lbl}
                                  className="rounded-md px-2 py-0.5 text-[11px]"
                                  style={{ backgroundColor: "var(--sw-glass-bg)", color: "var(--sw-muted)" }}
                                >
                                  {lbl}
                                </span>
                              ))}
                            </div>
                            {tm.starter_task_label_zh && (
                              <div className="mt-0.5 text-[11px]" style={{ color: "var(--sw-dim)" }}>
                                新手题：{tm.starter_task_label_zh}
                              </div>
                            )}
                          </td>
                          <td className="sw-mono text-[12px]">
                            <div>
                              解题 {tm.solve_submissions_count} · 出题 {tm.author_submissions_count}
                            </div>
                            <div className="text-[11px]" style={{ color: "var(--sw-ok)" }}>
                              最佳分 {tm.best_solve_reward > 0 ? (tm.best_solve_reward <= 1 ? (tm.best_solve_reward * 100).toFixed(2) : tm.best_solve_reward.toFixed(2)) : "—"}
                            </div>
                          </td>
                          <td className="text-right">
                            {canOverride ? (
                              addingMemberTeamId === tm.id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={addingMemberIdentifier}
                                    onChange={(e) => setAddingMemberIdentifier(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        void handleAdminAddTeamMember(tm.id);
                                      }
                                    }}
                                    placeholder="@handle / 邮箱"
                                    className="sw-input w-32 !py-1 text-xs"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => void handleAdminAddTeamMember(tm.id)}
                                    className="sw-btn-sm"
                                  >
                                    确定
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAddingMemberTeamId(null);
                                      setAddingMemberIdentifier("");
                                    }}
                                    className="sw-btn-sm"
                                  >
                                    取消
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAddingMemberTeamId(tm.id);
                                    setAddingMemberIdentifier("");
                                  }}
                                  className="sw-btn-sm"
                                >
                                  + 拉入队员
                                </button>
                              )
                            ) : (
                              <span className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                                只读
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                <PaginationBar
                  page={teamsPage}
                  totalPages={teamsTotalPages}
                  total={teamsTotal}
                  pageSize={teamsPageSize}
                  loading={teamsLoading}
                  onPageChange={(p) => void loadTeamsAndUsers(breakGlassKey || undefined, { teamsPage: p })}
                  onPageSizeChange={(sz) => void loadTeamsAndUsers(breakGlassKey || undefined, { teamsPage: 1, teamsPageSize: sz })}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="sw-table">
                  <thead>
                    <tr>
                      <th>用户</th>
                      <th>所属队伍</th>
                      <th>协议签署状态</th>
                      <th>提交数</th>
                      <th>注册时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {userRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="!py-10 text-center" style={{ color: "var(--sw-dim)" }}>
                          暂无用户记录
                        </td>
                      </tr>
                    ) : (
                      userRows.map((u) => (
                        <tr key={u.id}>
                          <td>
                            <div className="font-medium">
                              @{u.handle}{" "}
                              <span className="text-[11.5px] font-normal" style={{ color: "var(--sw-muted)" }}>
                                ({u.display_name})
                              </span>
                            </div>
                            <div className="sw-mono text-[11px]" style={{ color: "var(--sw-dim)" }}>
                              {u.email || "—"} · {u.connect_linked ? "Connect SSO" : "本地账号"}
                            </div>
                          </td>
                          <td>
                            {u.team_name ? (
                              <span
                                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px]"
                                style={{ backgroundColor: "var(--sw-gold-soft)", color: "var(--sw-gold)" }}
                              >
                                <span>{u.team_name}</span>
                                <span className="text-[10px] opacity-80">
                                  {u.team_role === "captain" ? "队长" : "队员"}
                                </span>
                              </span>
                            ) : (
                              <span className="text-[11.5px]" style={{ color: "var(--sw-dim)" }}>
                                个人参赛
                              </span>
                            )}
                          </td>
                          <td>
                            {u.agreement_accepted ? (
                              <div>
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                                  style={{ backgroundColor: "var(--sw-ok-soft)", color: "var(--sw-ok)" }}
                                >
                                  已同意 · {u.agreement_version}
                                </span>
                                {u.agreement_confirmed_at && (
                                  <div className="sw-mono mt-0.5 text-[10.5px]" style={{ color: "var(--sw-dim)" }}>
                                    {formatTime(u.agreement_confirmed_at)}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span
                                className="rounded-full px-2 py-0.5 text-[11px]"
                                style={{ backgroundColor: "var(--sw-warn-soft)", color: "var(--sw-warn)" }}
                              >
                                未确认
                              </span>
                            )}
                          </td>
                          <td className="sw-mono text-[12px]">
                            解题 {u.solve_count} · 出题 {u.author_count}
                          </td>
                          <td className="sw-mono text-[11.5px]" style={{ color: "var(--sw-dim)" }}>
                            {formatTime(u.created_at)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                <PaginationBar
                  page={usersPage}
                  totalPages={usersTotalPages}
                  total={usersTotal}
                  pageSize={usersPageSize}
                  loading={teamsLoading}
                  onPageChange={(p) => void loadTeamsAndUsers(breakGlassKey || undefined, { usersPage: p })}
                  onPageSizeChange={(sz) => void loadTeamsAndUsers(breakGlassKey || undefined, { usersPage: 1, usersPageSize: sz })}
                />
              </div>
            )}
          </div>
        )}

        {/* Dynamic Pipeline & Rubrics Config Tab */}
        {activeTab === "pipeline" && canRead && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="sw-serif text-[17px] font-medium" style={{ color: "var(--sw-ink)" }}>
                  评审 Pipeline 与 Rubrics 动态配置
                </h3>
                <p className="mt-1 text-[12px]" style={{ color: "var(--sw-muted)" }}>
                  {pipelineMeta
                    ? `当前版本 v${pipelineMeta.version} · 最近更新：${pipelineMeta.updated_by}${pipelineMeta.updated_at ? ` (${formatTime(pipelineMeta.updated_at)})` : "（默认配置）"}`
                    : "正在加载配置..."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pipelineLoading}
                  onClick={() => void loadPipelineConfig(breakGlassKey || undefined)}
                  className="sw-btn-glass !py-1.5 !px-3.5 text-xs"
                >
                  {pipelineLoading ? "加载中..." : "刷新配置"}
                </button>
                {canManagePipeline && (
                  <button
                    type="button"
                    disabled={pipelineSaving}
                    onClick={() => void handleResetPipelineConfig()}
                    className="sw-btn-danger !py-1.5 !px-3.5 text-xs"
                  >
                    恢复默认
                  </button>
                )}
              </div>
            </div>

            {pipelineError && (
              <div
                className="rounded-xl px-4 py-3 text-xs"
                style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
              >
                {pipelineError}
              </div>
            )}

            {pipelineDraft && pipelineMeta && (
              <form onSubmit={handleSavePipelineConfig} className="space-y-5">
                {/* Section A: L0-L3 Pass Score & Grade Thresholds */}
                <div className="sw-panel space-y-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                      1. L0–L3 静态预检门槛与分级阈值
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: "var(--sw-muted)" }}>
                      <input
                        type="checkbox"
                        disabled={!canManagePipeline}
                        checked={pipelineDraft.require_critical_checks}
                        onChange={(e) =>
                          setPipelineDraft({ ...pipelineDraft, require_critical_checks: e.target.checked })
                        }
                      />
                      <span>强制关键检查项（Critical）全部通过</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div>
                      <label className="mb-1 block text-[11px]" style={{ color: "var(--sw-dim)" }}>
                        通过线 (pass_score)
                      </label>
                      <NumberStepper
                        min={0}
                        max={100}
                        step={1}
                        disabled={!canManagePipeline}
                        value={pipelineDraft.pass_score}
                        onChange={(next) => setPipelineDraft({ ...pipelineDraft, pass_score: next })}
                        className="w-full"
                      />
                    </div>
                    {(["S", "A", "B", "C"] as const).map((g) => (
                      <div key={g}>
                        <label className="mb-1 block text-[11px]" style={{ color: "var(--sw-dim)" }}>
                          等级 {g} 阈值
                        </label>
                        <NumberStepper
                          min={0}
                          max={100}
                          step={1}
                          disabled={!canManagePipeline}
                          value={pipelineDraft.grade_thresholds[g]}
                          onChange={(next) =>
                            setPipelineDraft({
                              ...pipelineDraft,
                              grade_thresholds: {
                                ...pipelineDraft.grade_thresholds,
                                [g]: next,
                              },
                            })
                          }
                          className="w-full"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2 pt-1">
                    <div className="text-[12px] font-medium" style={{ color: "var(--sw-muted)" }}>
                      逐项检查启停与分值权重（修改后总分自动归一化至 100 分）
                    </div>
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      {pipelineMeta.check_definitions.map((chk) => {
                        const disabled = pipelineDraft.disabled_check_ids.includes(chk.id);
                        const weightVal =
                          pipelineDraft.check_weight_overrides[chk.id] ?? chk.default_points;
                        return (
                          <div
                            key={chk.id}
                            className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                            style={{
                              backgroundColor: "var(--sw-glass-bg)",
                              opacity: disabled ? 0.55 : 1,
                            }}
                          >
                            <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={!canManagePipeline}
                                checked={!disabled}
                                onChange={(e) => {
                                  const nextDisabled = e.target.checked
                                    ? pipelineDraft.disabled_check_ids.filter((id) => id !== chk.id)
                                    : [...pipelineDraft.disabled_check_ids, chk.id];
                                  setPipelineDraft({ ...pipelineDraft, disabled_check_ids: nextDisabled });
                                }}
                              />
                              <span className="truncate" style={{ color: "var(--sw-ink)" }}>
                                <span className="sw-mono mr-1.5 text-[10.5px]" style={{ color: "var(--sw-gold)" }}>
                                  {chk.stage}
                                </span>
                                {chk.label}
                                {chk.critical && (
                                  <span className="ml-1 text-[10px]" style={{ color: "var(--sw-danger)" }}>
                                    *
                                  </span>
                                )}
                              </span>
                            </label>
                            <NumberStepper
                              compact
                              min={0}
                              max={50}
                              step={1}
                              disabled={!canManagePipeline || disabled}
                              value={weightVal}
                              onChange={(next) =>
                                setPipelineDraft({
                                  ...pipelineDraft,
                                  check_weight_overrides: {
                                    ...pipelineDraft.check_weight_overrides,
                                    [chk.id]: next,
                                  },
                                })
                              }
                              className="w-[88px] shrink-0"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Section B: L5 Paper Review Rubrics */}
                <div className="sw-panel space-y-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                      2. L5 科学评审 Rubrics（astro-paper-review）
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: "var(--sw-muted)" }}>
                      <input
                        type="checkbox"
                        disabled={!canManagePipeline}
                        checked={pipelineDraft.l5_paper_review.enabled}
                        onChange={(e) =>
                          setPipelineDraft({
                            ...pipelineDraft,
                            l5_paper_review: {
                              ...pipelineDraft.l5_paper_review,
                              enabled: e.target.checked,
                            },
                          })
                        }
                      />
                      <span>启用 L5 科学评审</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px]" style={{ color: "var(--sw-dim)" }}>
                        评审 LLM 模型
                      </label>
                      <input
                        type="text"
                        disabled={!canManagePipeline}
                        value={pipelineDraft.l5_paper_review.model}
                        onChange={(e) =>
                          setPipelineDraft({
                            ...pipelineDraft,
                            l5_paper_review: { ...pipelineDraft.l5_paper_review, model: e.target.value },
                          })
                        }
                        className="sw-input sw-mono w-full"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px]" style={{ color: "var(--sw-dim)" }}>
                        综合推荐分 S 通过线
                      </label>
                      <NumberStepper
                        min={0}
                        max={100}
                        step={1}
                        disabled={!canManagePipeline}
                        value={pipelineDraft.l5_paper_review.pass_min_s}
                        onChange={(next) =>
                          setPipelineDraft({
                            ...pipelineDraft,
                            l5_paper_review: {
                              ...pipelineDraft.l5_paper_review,
                              pass_min_s: next,
                            },
                          })
                        }
                        className="w-full"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                      Q 维度权重（A1–F2，默认和 100）：
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                      {Object.entries(pipelineDraft.l5_paper_review.q_weights).map(([k, v]) => (
                        <div key={k}>
                          <label className="mb-1 block sw-mono text-[10.5px]" style={{ color: "var(--sw-dim)" }}>
                            {k}
                          </label>
                          <NumberStepper
                            compact
                            min={0}
                            max={50}
                            step={1}
                            disabled={!canManagePipeline}
                            value={v}
                            onChange={(next) =>
                              setPipelineDraft({
                                ...pipelineDraft,
                                l5_paper_review: {
                                  ...pipelineDraft.l5_paper_review,
                                  q_weights: {
                                    ...pipelineDraft.l5_paper_review.q_weights,
                                    [k]: next,
                                  },
                                },
                              })
                            }
                            className="w-full"
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                      T 科学品味满分（T1–T5，默认和 100）：
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                      {Object.entries(pipelineDraft.l5_paper_review.t_max).map(([k, v]) => (
                        <div key={k}>
                          <label className="mb-1 block sw-mono text-[10.5px]" style={{ color: "var(--sw-dim)" }}>
                            {k}
                          </label>
                          <NumberStepper
                            compact
                            min={0}
                            max={50}
                            step={1}
                            disabled={!canManagePipeline}
                            value={v}
                            onChange={(next) =>
                              setPipelineDraft({
                                ...pipelineDraft,
                                l5_paper_review: {
                                  ...pipelineDraft.l5_paper_review,
                                  t_max: {
                                    ...pipelineDraft.l5_paper_review.t_max,
                                    [k]: next,
                                  },
                                },
                              })
                            }
                            className="w-full"
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sw-dim)" }}>
                      附加评审 Rubrics 说明（注入评审提示词）
                    </label>
                    <textarea
                      rows={3}
                      disabled={!canManagePipeline}
                      value={pipelineDraft.l5_paper_review.custom_rubric_notes}
                      onChange={(e) =>
                        setPipelineDraft({
                          ...pipelineDraft,
                          l5_paper_review: {
                            ...pipelineDraft.l5_paper_review,
                            custom_rubric_notes: e.target.value,
                          },
                        })
                      }
                      placeholder="例如：重点核查 Gaia DR4 盲测防查表与物理可证伪预测..."
                      className="sw-input w-full"
                    />
                  </div>
                </div>

                {/* Audit Reason & Save */}
                {canManagePipeline ? (
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="min-w-[260px] flex-1 space-y-1">
                      <label className="block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                        变更审计原因 *
                      </label>
                      <input
                        type="text"
                        required
                        value={pipelineReason}
                        onChange={(e) => setPipelineReason(e.target.value)}
                        className="sw-input w-full"
                      />
                    </div>
                    {isBreakGlassMode && (
                      <div className="w-44 space-y-1">
                        <label className="block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                          应急操作人 *
                        </label>
                        <input
                          type="text"
                          required
                          value={pipelineActor}
                          onChange={(e) => setPipelineActor(e.target.value)}
                          placeholder="例如：oushigang"
                          className="sw-input w-full"
                        />
                      </div>
                    )}
                    <button type="submit" disabled={pipelineSaving} className="sw-btn-primary">
                      {pipelineSaving ? "保存中..." : "保存 Pipeline 配置"}
                    </button>
                  </div>
                ) : (
                  <div className="text-xs" style={{ color: "var(--sw-dim)" }}>
                    当前账号为只读查看模式；修改 Pipeline 配置需要 Connect 权限 <code className="sw-mono">admin:pipeline:manage</code>。
                  </div>
                )}
              </form>
            )}
          </div>
        )}

        {/* Stage 3 & 4: Community Reviews, RSI Loop, Science Team Notes & Appeals */}
        {activeTab === "reviews" && canRead && (
          <ReviewGovernancePanel
            adminKey={breakGlassKey || undefined}
            canOverride={canOverride}
            canManagePipeline={canManagePipeline}
            onToast={setToast}
            onAuditChanged={() => {
              if (canViewAudit) {
                void loadAuditOnly(1);
              }
            }}
          />
        )}

        {/* Managed Private Assets (Official Tasks, Private Eval Pipeline, Legal/Privacy) */}
        {activeTab === "assets" && canRead && (
          <ManagedAssetsPanel
            adminKey={breakGlassKey || undefined}
            canManage={canManagePipeline}
            onToast={setToast}
            onAuditChanged={() => {
              if (canViewAudit) {
                void loadAuditOnly(1);
              }
            }}
          />
        )}

        {/* Embedded Interactive Admin API Docs */}
        {activeTab === "api-docs" && canRead && (
          <AdminApiDocsPanel
            adminKey={breakGlassKey || undefined}
            onToast={setToast}
          />
        )}

        {/* Audit Logs Table */}
        {activeTab === "audit" && canViewAudit && (
          <div className="overflow-x-auto">
            <table className="sw-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>操作人</th>
                  <th>动作 / 目标</th>
                  <th>原因</th>
                  <th>变更详情</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {auditRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="!py-10 text-center" style={{ color: "var(--sw-dim)" }}>
                      暂无审计记录
                    </td>
                  </tr>
                ) : (
                  auditRows.map((log) => (
                    <tr key={log.id}>
                      <td className="sw-mono font-medium">#{log.id}</td>
                      <td className="font-medium">{log.actor}</td>
                      <td>
                        <div className="sw-mono text-[12px]">{log.action}</div>
                        <div className="sw-mono mt-0.5 text-[11px]" style={{ color: "var(--sw-dim)" }}>
                          {log.target_type} #{log.target_id}
                        </div>
                      </td>
                      <td className="max-w-[220px] text-[12.5px]">{log.reason}</td>
                      <td className="sw-mono max-w-[280px] text-[11px]" style={{ color: "var(--sw-muted)" }}>
                        <div className="truncate">前: {JSON.stringify(log.before)}</div>
                        <div className="truncate">后: {JSON.stringify(log.after)}</div>
                      </td>
                      <td className="sw-mono text-[11.5px]" style={{ color: "var(--sw-dim)" }}>
                        {formatTime(log.created_at)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <PaginationBar
              page={auditPage}
              totalPages={auditTotalPages}
              total={auditTotal}
              pageSize={auditPageSize}
              loading={dataLoading}
              onPageChange={(p) => void loadAuditOnly(p)}
              onPageSizeChange={(sz) => void loadAuditOnly(1, sz)}
            />
          </div>
        )}

        {/* Simplified Connect RBAC Overview & Quick Member Role Management */}
        {activeTab === "connect" && canRead && (() => {
          const connectBaseUrl = (
            connectCatalog?.issuer ||
            principal.connect_issuer ||
            "https://connect.annealing.cn"
          ).replace(/\/+$/, "");
          const connectAppsUrl = `${connectBaseUrl}/apps`;

          // Build unified permission metadata lookup (remote + declared + wildcard fallbacks)
          const permMetaMap = new Map<string, { name: string; category: string; description: string }>(
            Object.entries(FALLBACK_PERMISSION_META)
          );
          for (const p of connectCatalog?.declared_manifest.permissions ?? []) {
            permMetaMap.set(p.key, {
              name: p.name,
              category: p.category,
              description: p.description || p.name,
            });
          }
          for (const p of connectCatalog?.remote_permissions ?? []) {
            const existing = permMetaMap.get(p.key);
            permMetaMap.set(p.key, {
              name: p.name || existing?.name || p.key,
              category: p.category || existing?.category || "其他",
              description: p.description || existing?.description || p.name || p.key,
            });
          }

          const allKnownPermKeys = Array.from(permMetaMap.keys()).filter((k) => k !== "*" && !k.endsWith(":*"));
          const resolvePerm = (key: string) =>
            permMetaMap.get(key) ?? { name: key, category: "其他", description: key };

          // Prefer remote roles from Connect when available; enrich missing descriptions from declared manifest
          const declaredRoleMap = new Map(
            (connectCatalog?.declared_manifest.roles ?? []).map((r) => [r.key, r])
          );
          const displayRoles =
            connectCatalog && connectCatalog.remote_roles.length > 0
              ? connectCatalog.remote_roles.map((r) => {
                  const fallback = declaredRoleMap.get(r.key);
                  return {
                    key: r.key,
                    name: r.name || fallback?.name || r.key,
                    description: r.description || fallback?.description || "",
                    permissions: r.permissions ?? [],
                    isDefault: r.isDefault,
                    isSystem: r.isSystem,
                  };
                })
              : (connectCatalog?.declared_manifest.roles ?? []).map((r) => ({
                  key: r.key,
                  name: r.name,
                  description: r.description,
                  permissions: r.permissions ?? [],
                  isDefault: r.isDefault,
                  isSystem: false,
                }));

          const roleNameMap = new Map(displayRoles.map((r) => [r.key, r.name]));

          // Only show one-click sync banner when Connect is missing declared permissions/roles
          const remotePermKeys = new Set((connectCatalog?.remote_permissions ?? []).map((p) => p.key));
          const remoteRoleKeys = new Set((connectCatalog?.remote_roles ?? []).map((r) => r.key));
          const missingPermCount = connectCatalog?.configured
            ? connectCatalog.declared_manifest.permissions.filter((p) => !remotePermKeys.has(p.key)).length
            : 0;
          const missingRoleCount = connectCatalog?.configured
            ? connectCatalog.declared_manifest.roles.filter((r) => !remoteRoleKeys.has(r.key)).length
            : 0;
          const hasMissingManifest = missingPermCount > 0 || missingRoleCount > 0;

          return (
            <div className="space-y-5">
              {/* Top Header */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="sw-serif text-[17px] font-medium" style={{ color: "var(--sw-ink)" }}>
                    权限与成员
                  </h3>
                  <p className="mt-0.5 text-[12px]" style={{ color: "var(--sw-muted)" }}>
                    角色与权限由 Annealing Connect 统一托管，支持查看各角色权限点及快捷分配成员角色
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={connectLoading}
                    onClick={() => void loadConnectData(breakGlassKey || undefined)}
                    className="sw-btn-glass !py-1.5 !px-3.5 text-xs"
                  >
                    {connectLoading ? "刷新中..." : "刷新"}
                  </button>
                  {canManageMembers && connectCatalog?.configured && (
                    <button
                      type="button"
                      onClick={() => openAssignMemberModal()}
                      className="sw-btn-primary !py-1.5 !px-4 text-xs"
                    >
                      + 分配角色
                    </button>
                  )}
                  <a
                    href={connectAppsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="sw-btn-glass !py-1.5 !px-3.5 text-xs"
                  >
                    前往 Connect 管理 ↗
                  </a>
                </div>
              </div>

              {connectError && (
                <div
                  className="rounded-2xl px-4 py-3 text-xs"
                  style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
                >
                  {connectError}
                </div>
              )}

              {/* Subtle sync notice only when declared permissions/roles are missing on Connect */}
              {canManageMembers && connectCatalog?.configured && hasMissingManifest && (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs"
                  style={{ backgroundColor: "var(--sw-warn-soft)", color: "var(--sw-warn)" }}
                >
                  <span>
                    检测到 Connect 尚缺 {missingPermCount} 项权限点与 {missingRoleCount} 个默认角色定义，可一键补齐。
                  </span>
                  <button
                    type="button"
                    disabled={connectSyncing}
                    onClick={() => void handleSyncManifest()}
                    className="sw-btn-sm"
                  >
                    {connectSyncing ? "同步中..." : "一键补齐"}
                  </button>
                </div>
              )}

              {/* Current User's Effective Permissions Bar */}
              <div className="sw-well flex flex-col gap-2.5 p-4 text-xs sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium" style={{ color: "var(--sw-ink)" }}>
                      我的当前权限
                    </span>
                    <span className="sw-mono text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                      @{principal.actor}
                    </span>
                    {principal.app_roles.map((rk) => (
                      <span
                        key={rk}
                        className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: "var(--sw-gold-soft)", color: "var(--sw-gold)" }}
                      >
                        {roleNameMap.get(rk) || rk}
                        <span className="sw-mono ml-1 opacity-75">{rk}</span>
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {principal.app_permissions.length === 0 ? (
                      <span style={{ color: "var(--sw-dim)" }}>暂无显式应用权限点</span>
                    ) : (
                      principal.app_permissions.map((pk) => {
                        const meta = resolvePerm(pk);
                        return (
                          <span
                            key={pk}
                            title={meta.description}
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px]"
                            style={{ backgroundColor: "var(--sw-ok-soft)", color: "var(--sw-ok)" }}
                          >
                            <span>{meta.name}</span>
                            <span className="sw-mono text-[10px] opacity-70">{pk}</span>
                          </span>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Compact Role -> Permissions Reference (single-row pill strip + on-demand drawer / collapsible table) */}
              {displayRoles.length > 0 && (() => {
                const activeRole = inspectedRoleKey
                  ? displayRoles.find((r) => r.key === inspectedRoleKey) ?? null
                  : null;
                return (
                  <div className="sw-well space-y-2.5 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium" style={{ color: "var(--sw-ink)" }}>
                          角色权限速览（{displayRoles.length}）
                        </span>
                        <span className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                          点击角色查看权限点
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRolesTableExpanded((v) => !v)}
                        className="sw-btn-sm !py-1 !px-2.5 text-[11px]"
                      >
                        {rolesTableExpanded ? "收起完整对照表" : "展开完整对照表"}
                      </button>
                    </div>

                    {/* Compact horizontal pill selector */}
                    <div className="flex flex-wrap gap-1.5">
                      {displayRoles.map((role) => {
                        const selected = !rolesTableExpanded && inspectedRoleKey === role.key;
                        return (
                          <button
                            key={role.key}
                            type="button"
                            onClick={() => {
                              setRolesTableExpanded(false);
                              setInspectedRoleKey((prev) => (prev === role.key ? null : role.key));
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] transition-colors"
                            style={{
                              backgroundColor: selected ? "var(--sw-gold-soft)" : "var(--sw-glass-bg)",
                              color: selected ? "var(--sw-gold)" : "var(--sw-ink)",
                              border: `1px solid ${selected ? "var(--sw-gold)" : "transparent"}`,
                            }}
                          >
                            <span className="font-medium">{role.name}</span>
                            <span className="sw-mono text-[10.5px] opacity-70">{role.key}</span>
                            <span
                              className="sw-mono rounded-full px-1.5 text-[10px]"
                              style={{ backgroundColor: "rgba(255,255,255,0.08)", color: "var(--sw-muted)" }}
                            >
                              {role.permissions.length}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Single-role compact inspector strip when a pill is clicked */}
                    {!rolesTableExpanded && activeRole && (() => {
                      const wildcardCovered = activeRole.permissions.flatMap((pk) =>
                        expandWildcardPermissions(pk, allKnownPermKeys)
                      );
                      const uniqueCovered = Array.from(new Set(wildcardCovered)).filter(
                        (k) => !activeRole.permissions.includes(k)
                      );
                      return (
                        <div
                          className="space-y-2 border-t pt-2.5"
                          style={{ borderColor: "var(--sw-divider)" }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium" style={{ color: "var(--sw-ink)" }}>
                                {activeRole.name}
                              </span>
                              <span className="sw-mono text-[11px]" style={{ color: "var(--sw-gold)" }}>
                                {activeRole.key}
                              </span>
                              {activeRole.isDefault && (
                                <span
                                  className="rounded-full px-2 py-0.5 text-[10px]"
                                  style={{ backgroundColor: "var(--sw-glass-bg)", color: "var(--sw-muted)" }}
                                >
                                  默认角色
                                </span>
                              )}
                              {activeRole.description && (
                                <span style={{ color: "var(--sw-muted)" }}>— {activeRole.description}</span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => setInspectedRoleKey(null)}
                              className="text-[11px] hover:opacity-80"
                              style={{ color: "var(--sw-dim)" }}
                            >
                              收起
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {activeRole.permissions.map((pk) => {
                              const meta = resolvePerm(pk);
                              const isAdminPerm = pk.startsWith("admin:") || pk === "*" || pk === "platform:manage";
                              return (
                                <span
                                  key={pk}
                                  title={`${meta.name} (${pk})：${meta.description}`}
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px]"
                                  style={{
                                    backgroundColor: isAdminPerm ? "var(--sw-gold-soft)" : "var(--sw-glass-bg)",
                                    color: isAdminPerm ? "var(--sw-gold)" : "var(--sw-ink)",
                                  }}
                                >
                                  <span>{meta.name}</span>
                                  <span className="sw-mono text-[10px] opacity-65">{pk}</span>
                                </span>
                              );
                            })}
                          </div>
                          {uniqueCovered.length > 0 && (
                            <div className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                              通配覆盖：{uniqueCovered.map((k) => resolvePerm(k).name).join("、")}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Compact collapsible table view (only when user clicks 展开完整对照表) */}
                    {rolesTableExpanded && (
                      <div className="overflow-x-auto border-t pt-2" style={{ borderColor: "var(--sw-divider)" }}>
                        <table className="sw-table">
                          <thead>
                            <tr>
                              <th className="w-40">角色</th>
                              <th className="w-56">说明</th>
                              <th>权限点</th>
                            </tr>
                          </thead>
                          <tbody>
                            {displayRoles.map((role) => (
                              <tr key={role.key}>
                                <td>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-medium">{role.name}</span>
                                    <span className="sw-mono text-[10.5px]" style={{ color: "var(--sw-gold)" }}>
                                      {role.key}
                                    </span>
                                  </div>
                                </td>
                                <td className="text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                                  {role.description || "—"}
                                </td>
                                <td>
                                  <div className="flex flex-wrap gap-1">
                                    {role.permissions.map((pk) => {
                                      const meta = resolvePerm(pk);
                                      return (
                                        <span
                                          key={pk}
                                          title={`${meta.name} (${pk})：${meta.description}`}
                                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px]"
                                          style={{ backgroundColor: "var(--sw-glass-bg)", color: "var(--sw-ink)" }}
                                        >
                                          <span>{meta.name}</span>
                                          <span className="sw-mono opacity-60">{pk}</span>
                                        </span>
                                      );
                                    })}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Members Table */}
              {connectCatalog?.configured ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[13px] font-medium" style={{ color: "var(--sw-ink)" }}>
                      已授权成员（共 {connectMembersTotal} 人）
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={memberSearchQuery}
                        onChange={(e) => setMemberSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void loadConnectData(breakGlassKey || undefined, memberSearchQuery, 1, memberPageSize);
                          }
                        }}
                        placeholder="按用户名 / 姓名筛选"
                        className="sw-input w-44 !py-1.5"
                      />
                      <button
                        type="button"
                        onClick={() => void loadConnectData(breakGlassKey || undefined, memberSearchQuery, 1, memberPageSize)}
                        className="sw-btn-sm !py-1.5 !px-3.5"
                      >
                        筛选
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="sw-table">
                      <thead>
                        <tr>
                          <th>成员</th>
                          <th>角色</th>
                          <th>实际生效权限点</th>
                          <th className="text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {connectMembers.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="!py-8 text-center" style={{ color: "var(--sw-dim)" }}>
                              暂无显式成员记录
                            </td>
                          </tr>
                        ) : (
                          connectMembers.map((m) => {
                            const hasAdvancedOverride =
                              (m.extraPermissions?.length ?? 0) > 0 || (m.deniedPermissions?.length ?? 0) > 0;
                            const effectiveList = m.effectivePermissions ?? [];
                            const visiblePerms = effectiveList.slice(0, 5);
                            const hiddenCount = Math.max(0, effectiveList.length - visiblePerms.length);
                            return (
                              <tr key={m.id}>
                                <td>
                                  <div className="font-medium">@{m.username}</div>
                                  <div className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                                    {m.displayName}
                                  </div>
                                </td>
                                <td>
                                  <div className="flex flex-wrap gap-1.5">
                                    {m.roles.map((rk) => (
                                      <span
                                        key={rk}
                                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                                        style={{ backgroundColor: "var(--sw-gold-soft)", color: "var(--sw-gold)" }}
                                      >
                                        <span>{roleNameMap.get(rk) || rk}</span>
                                        <span className="sw-mono text-[10px] opacity-75">{rk}</span>
                                      </span>
                                    ))}
                                  </div>
                                </td>
                                <td>
                                  <div className="flex flex-wrap items-center gap-1">
                                    {visiblePerms.length === 0 ? (
                                      <span className="text-[11.5px]" style={{ color: "var(--sw-dim)" }}>
                                        —
                                      </span>
                                    ) : (
                                      visiblePerms.map((pk) => {
                                        const meta = resolvePerm(pk);
                                        return (
                                          <span
                                            key={pk}
                                            title={`${meta.name} (${pk})：${meta.description}`}
                                            className="rounded-md px-2 py-0.5 text-[11px]"
                                            style={{ backgroundColor: "var(--sw-glass-bg)", color: "var(--sw-ink)" }}
                                          >
                                            {meta.name}
                                          </span>
                                        );
                                      })
                                    )}
                                    {hiddenCount > 0 && (
                                      <span
                                        title={effectiveList
                                          .slice(5)
                                          .map((pk) => `${resolvePerm(pk).name} (${pk})`)
                                          .join("、")}
                                        className="sw-mono rounded-md px-2 py-0.5 text-[10.5px]"
                                        style={{ backgroundColor: "var(--sw-glass-bg)", color: "var(--sw-muted)" }}
                                      >
                                        +{hiddenCount}
                                      </span>
                                    )}
                                    {hasAdvancedOverride && (
                                      <a
                                        href={connectAppsUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        title={`额外权限: ${m.extraPermissions.join(", ") || "无"}；显式拒绝: ${m.deniedPermissions.join(", ") || "无"}`}
                                        className="rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                                        style={{ backgroundColor: "var(--sw-warn-soft)", color: "var(--sw-warn)" }}
                                      >
                                        含高级覆写 ↗
                                      </a>
                                    )}
                                  </div>
                                </td>
                                <td className="text-right">
                                  {canManageMembers ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => openAssignMemberModal(m)}
                                        className="sw-btn-sm"
                                      >
                                        调整角色
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void handleRemoveConnectMember(m.username)}
                                        className="sw-btn-danger !py-1 !px-3 text-[11px]"
                                      >
                                        移除
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                                      只读
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                    <PaginationBar
                      page={memberPage}
                      totalPages={memberTotalPages}
                      total={connectMembersTotal}
                      pageSize={memberPageSize}
                      pageSizeOptions={[10, 15, 30, 50]}
                      loading={connectLoading}
                      onPageChange={(p) => void loadConnectData(breakGlassKey || undefined, memberSearchQuery, p, memberPageSize)}
                      onPageSizeChange={(sz) => void loadConnectData(breakGlassKey || undefined, memberSearchQuery, 1, sz)}
                    />
                  </div>
                </div>
              ) : (
                <div className="sw-well p-4 text-xs" style={{ color: "var(--sw-muted)" }}>
                  尚未配置 Connect 应用管理凭证，当前仅展示代码声明的角色与权限对照。
                </div>
              )}

              {/* Connect Advanced Operations Guidance */}
              <div className="sw-well flex flex-col gap-3 p-4 text-xs sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-0.5">
                  <div className="font-medium" style={{ color: "var(--sw-ink)" }}>
                    高级权限配置请在 Annealing Connect 操作
                  </div>
                  <p style={{ color: "var(--sw-muted)" }}>
                    新建或编辑自定义角色、增删权限字典、单人额外授权/显式拒绝、应用管理令牌与 SSO 设置，均在 Connect 应用权限台统一管理。
                  </p>
                </div>
                <a
                  href={connectAppsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="sw-btn-glass shrink-0 !py-1.5 !px-4 text-xs"
                >
                  打开 Connect 权限台 ↗
                </a>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Solve Override Modal */}
      {editingSolve && (
        <div className="sw-modal-backdrop" onClick={() => setEditingSolve(null)}>
          <form
            onSubmit={submitSolveOverride}
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-sheet space-y-4 p-6 sm:p-7"
          >
            <div className="flex items-center justify-between">
              <h3 className="sw-serif text-[19px] font-medium" style={{ color: "var(--sw-ink)" }}>
                覆写解题提交 #{editingSolve.id}
              </h3>
              <button type="button" onClick={() => setEditingSolve(null)} className="sw-btn-sm" aria-label="关闭">
                关闭
              </button>
            </div>
            <div className="space-y-3 text-xs">
              {isBreakGlassMode ? (
                <div>
                  <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                    应急操作人标识（审计将记为 key:&lt;actor&gt;）*
                  </label>
                  <input
                    type="text"
                    required
                    value={solveActor}
                    onChange={(e) => setSolveActor(e.target.value)}
                    placeholder="例如：oushigang"
                    className="sw-input w-full"
                  />
                </div>
              ) : (
                <div className="sw-well px-3.5 py-2.5 text-[12px]" style={{ color: "var(--sw-muted)" }}>
                  审计操作人：<span className="sw-mono font-medium" style={{ color: "var(--sw-ink)" }}>@{principal.actor}</span>（自动取自当前登录态）
                </div>
              )}
              <div>
                <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                  审计原因 (reason) *
                </label>
                <textarea
                  required
                  rows={2}
                  value={solveReason}
                  onChange={(e) => setSolveReason(e.target.value)}
                  placeholder="说明复核依据（写入不可篡改审计日志）"
                  className="sw-input w-full resize-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                    public_reward（0–1 奖励值，如 0.85 = 85 分）
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    min="0"
                    max="1"
                    value={solveReward}
                    onChange={(e) => setSolveReward(e.target.value)}
                    placeholder="留空不改"
                    className="sw-input sw-mono w-full"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                    status
                  </label>
                  <input
                    type="text"
                    value={solveNewStatus}
                    onChange={(e) => setSolveNewStatus(e.target.value)}
                    placeholder="留空不改"
                    className="sw-input w-full"
                  />
                </div>
              </div>
            </div>
            {overrideError && (
              <div
                className="rounded-xl px-3.5 py-2.5 text-xs"
                style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
              >
                {overrideError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingSolve(null)} className="sw-btn-glass">
                取消
              </button>
              <button type="submit" disabled={overrideSubmitting} className="sw-btn-primary">
                {overrideSubmitting ? "提交中..." : "确认覆写"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Author Override Modal */}
      {editingAuthor && (
        <div className="sw-modal-backdrop" onClick={() => setEditingAuthor(null)}>
          <form
            onSubmit={submitAuthorOverride}
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-sheet space-y-4 p-6 sm:p-7"
          >
            <div className="flex items-center justify-between">
              <h3 className="sw-serif text-[19px] font-medium" style={{ color: "var(--sw-ink)" }}>
                覆写出题提交 #{editingAuthor.id}
              </h3>
              <button type="button" onClick={() => setEditingAuthor(null)} className="sw-btn-sm" aria-label="关闭">
                关闭
              </button>
            </div>
            <div className="space-y-3 text-xs">
              {isBreakGlassMode ? (
                <div>
                  <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                    应急操作人标识（审计将记为 key:&lt;actor&gt;）*
                  </label>
                  <input
                    type="text"
                    required
                    value={authorActor}
                    onChange={(e) => setAuthorActor(e.target.value)}
                    placeholder="例如：oushigang"
                    className="sw-input w-full"
                  />
                </div>
              ) : (
                <div className="sw-well px-3.5 py-2.5 text-[12px]" style={{ color: "var(--sw-muted)" }}>
                  审计操作人：<span className="sw-mono font-medium" style={{ color: "var(--sw-ink)" }}>@{principal.actor}</span>（自动取自当前登录态）
                </div>
              )}
              <div>
                <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                  审计原因 (reason) *
                </label>
                <textarea
                  required
                  rows={2}
                  value={authorReason}
                  onChange={(e) => setAuthorReason(e.target.value)}
                  placeholder="说明复核依据（写入不可篡改审计日志）"
                  className="sw-input w-full resize-none"
                />
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                    score (0–100)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={authorScore}
                    onChange={(e) => setAuthorScore(e.target.value)}
                    placeholder="留空"
                    className="sw-input sw-mono w-full"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                    grade
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    value={authorGrade}
                    onChange={(e) => setAuthorGrade(e.target.value)}
                    placeholder="A/B/C"
                    className="sw-input w-full"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                    passed
                  </label>
                  <select
                    value={authorPassed}
                    onChange={(e) => setAuthorPassed(e.target.value)}
                    className="sw-input w-full"
                  >
                    <option value="unchanged">不修改</option>
                    <option value="true">通过</option>
                    <option value="false">未通过</option>
                  </select>
                </div>
              </div>
            </div>
            {overrideError && (
              <div
                className="rounded-xl px-3.5 py-2.5 text-xs"
                style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
              >
                {overrideError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingAuthor(null)} className="sw-btn-glass">
                取消
              </button>
              <button type="submit" disabled={overrideSubmitting} className="sw-btn-primary">
                {overrideSubmitting ? "提交中..." : "确认覆写"}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Author Review Detail Modal (L0-L3 + L5 Paper Review) */}
      {inspectingAuthor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(0, 0, 0, 0.72)", backdropFilter: "blur(8px)" }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectingAuthor(null);
          }}
        >
          <div className="sw-modal flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden">
            <div
              className="flex items-center justify-between px-6 py-4"
              style={{ borderBottom: "1px solid var(--sw-glass-border)" }}
            >
              <div>
                <h3 className="sw-serif text-[18px] font-medium" style={{ color: "var(--sw-ink)" }}>
                  审核明细 · #{inspectingAuthor.id} {inspectingAuthor.title}
                </h3>
                <div className="sw-mono mt-0.5 text-[11.5px]" style={{ color: "var(--sw-dim)" }}>
                  {inspectingAuthor.task_slug} · {inspectingAuthor.target_track} ·{" "}
                  {inspectingAuthor.user_handle ? `@${inspectingAuthor.user_handle}` : `uid:${inspectingAuthor.user_id}`}
                </div>
              </div>
              <button type="button" onClick={() => setInspectingAuthor(null)} aria-label="关闭">
                <IconX size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4 text-xs">
              {(() => {
                const rev = (inspectingAuthor.review || {}) as Record<string, any>;
                const stages = Array.isArray(rev.stages) ? rev.stages : [];
                const checks = Array.isArray(rev.checks) ? rev.checks : [];
                const paperRev = (rev.paper_review || rev.scientific_review || null) as Record<string, any> | null;
                return (
                  <>
                    <div className="sw-panel p-4 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium" style={{ color: "var(--sw-ink)" }}>
                          综合结论：{rev.summary || "暂无摘要"}
                        </span>
                        <span className="sw-mono font-medium" style={{ color: "var(--sw-gold)" }}>
                          {inspectingAuthor.rankable === false ? inspectingAuthor.review_label || "—" : inspectingAuthor.pending_review || inspectingAuthor.grade === "待复核"
                            ? "待复核"
                            : `${inspectingAuthor.score?.toFixed(1) ?? "—"} 分 (${inspectingAuthor.grade || "—"})`}
                        </span>
                      </div>
                      {stages.length > 0 && (
                        <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
                          {stages.map((st: any) => (
                            <div key={st.id} className="rounded-xl p-2.5" style={{ backgroundColor: "var(--sw-glass-bg)" }}>
                              <div className="sw-mono text-[10.5px]" style={{ color: "var(--sw-dim)" }}>
                                {st.id} · {st.name}
                              </div>
                              <div className="sw-mono mt-1 text-[14px] font-medium" style={{ color: st.passed ? "var(--sw-ok)" : "var(--sw-warn)" }}>
                                {st.score} / {st.max_score}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {paperRev && (
                      <div className="sw-panel space-y-2 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium" style={{ color: "var(--sw-gold)" }}>
                            L5 科学评审（astro-paper-review）
                          </span>
                          <span className="sw-mono text-[11px]" style={{ color: "var(--sw-ink)" }}>
                            Q: {paperRev.Q ?? paperRev.q_score ?? "—"} · T: {paperRev.T ?? paperRev.t_score ?? "—"} · S:{" "}
                            {paperRev.S ?? paperRev.s_score ?? "—"} · {paperRev.revision_level || "—"}
                          </span>
                        </div>
                        {paperRev.summary && (
                          <p className="leading-relaxed" style={{ color: "var(--sw-muted)" }}>
                            {paperRev.summary}
                          </p>
                        )}
                      </div>
                    )}

                    {checks.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-medium" style={{ color: "var(--sw-muted)" }}>
                          逐项检查（{checks.length} 项）
                        </div>
                        <div className="space-y-1">
                          {checks.map((c: any) => (
                            <div
                              key={c.id}
                              className="flex items-center justify-between gap-3 rounded-xl px-3 py-2"
                              style={{ backgroundColor: "var(--sw-glass-bg)" }}
                            >
                              <div className="min-w-0">
                                <span className="sw-mono mr-1.5 text-[10.5px]" style={{ color: "var(--sw-gold)" }}>
                                  {c.stage}
                                </span>
                                <span style={{ color: "var(--sw-ink)" }}>{c.label}</span>
                                <div className="sw-mono truncate text-[10.5px]" style={{ color: "var(--sw-dim)" }}>
                                  {c.detail}
                                </div>
                              </div>
                              <span
                                className="sw-mono shrink-0 text-[11px] font-medium"
                                style={{ color: c.passed ? "var(--sw-ok)" : "var(--sw-danger)" }}
                              >
                                {c.points}/{c.max_points}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            <div
              className="flex justify-end gap-2 px-6 py-3.5"
              style={{ borderTop: "1px solid var(--sw-glass-border)" }}
            >
              <button
                type="button"
                onClick={() => void handleDownloadAuthorPkg(inspectingAuthor)}
                className="sw-btn-glass"
              >
                下载题目包
              </button>
              {canOverride && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const target = inspectingAuthor;
                      setInspectingAuthor(null);
                      void handleRerunAuthor(target);
                    }}
                    className="sw-btn-glass"
                  >
                    重新评审
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = inspectingAuthor;
                      setInspectingAuthor(null);
                      openAuthorOverride(target);
                    }}
                    className="sw-btn-glass"
                  >
                    覆写此提交
                  </button>
                </>
              )}
              <button type="button" onClick={() => setInspectingAuthor(null)} className="sw-btn-primary">
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Solve Submission Detail Modal */}
      {inspectingSolve && (
        <div className="sw-modal-backdrop" onClick={() => setInspectingSolve(null)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-sheet flex max-h-[86vh] w-full max-w-[760px] flex-col overflow-hidden"
          >
            <div
              className="flex items-center justify-between px-6 py-4"
              style={{ borderBottom: "1px solid var(--sw-glass-border)" }}
            >
              <div>
                <h3 className="sw-serif text-[18px] font-medium" style={{ color: "var(--sw-ink)" }}>
                  解题提交详情 #{inspectingSolve.id}
                </h3>
                <div className="sw-mono mt-0.5 text-[11px]" style={{ color: "var(--sw-dim)" }}>
                  {inspectingSolve.user_handle ? `@${inspectingSolve.user_handle}` : `uid:${inspectingSolve.user_id}`}
                  {inspectingSolve.team_name ? ` · 队伍 ${inspectingSolve.team_name}` : ""}
                  {" · "}
                  {inspectingSolve.track}
                  {" · "}
                  {formatTime(inspectingSolve.created_at)}
                </div>
              </div>
              <button type="button" onClick={() => setInspectingSolve(null)} className="sw-btn-sm">
                关闭
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="sw-well p-3">
                  <div className="text-[11px]" style={{ color: "var(--sw-dim)" }}>状态 / 评测态</div>
                  <div className="sw-mono mt-1 font-medium" style={{ color: "var(--sw-ink)" }}>
                    {inspectingSolve.status} / {inspectingSolve.eval_state}
                  </div>
                </div>
                <div className="sw-well p-3">
                  <div className="text-[11px]" style={{ color: "var(--sw-dim)" }}>得分（百分制 / 原始 reward）</div>
                  <div className="sw-mono mt-1 font-medium" style={{ color: "var(--sw-gold)" }}>
                    {inspectingSolve.public_reward !== null && inspectingSolve.public_reward !== undefined
                      ? `${toScore100(inspectingSolve.public_reward).toFixed(2)} / 100 (${inspectingSolve.public_reward.toFixed(4)})`
                      : "—"}
                  </div>
                </div>
                <div className="sw-well p-3">
                  <div className="text-[11px]" style={{ color: "var(--sw-dim)" }}>模型 / Harness</div>
                  <div className="sw-mono mt-1 truncate" style={{ color: "var(--sw-ink)" }}>
                    {inspectingSolve.model_name || "—"} {inspectingSolve.agent_harness ? `· ${inspectingSolve.agent_harness}` : ""}
                  </div>
                </div>
                <div className="sw-well p-3">
                  <div className="text-[11px]" style={{ color: "var(--sw-dim)" }}>可信等级</div>
                  <div className="sw-mono mt-1" style={{ color: "var(--sw-ink)" }}>
                    {inspectingSolve.trust_tier || "—"}
                  </div>
                </div>
              </div>

              {inspectingSolve.zero_reason && (
                <div
                  className="rounded-xl px-4 py-3 text-xs leading-relaxed"
                  style={{ backgroundColor: "var(--sw-warn-soft)", color: "var(--sw-warn)" }}
                >
                  <div className="font-medium">零分 / 异常说明（zero_reason）</div>
                  <div className="sw-mono mt-1 break-all">{inspectingSolve.zero_reason}</div>
                </div>
              )}

              {inspectingSolve.verification_runs.length > 0 && (
                <div className="space-y-2">
                  <div className="font-medium" style={{ color: "var(--sw-muted)" }}>
                    沙箱验证运行记录（{inspectingSolve.verification_runs.length}）
                  </div>
                  {inspectingSolve.verification_runs.map((run) => (
                    <div key={run.id} className="sw-well space-y-2 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="sw-mono font-medium" style={{ color: "var(--sw-ink)" }}>
                          Run #{run.id} · {run.sandbox_mode} · {run.duration_sec}s
                        </span>
                        <span className="sw-mono text-[11px]" style={{ color: run.l0_passed ? "var(--sw-ok)" : "var(--sw-danger)" }}>
                          L0: {run.l0_passed ? "PASS" : "FAIL"} · L1: {run.l1_score}
                        </span>
                      </div>
                      {run.l2_flags && run.l2_flags.length > 0 && (
                        <div className="sw-mono text-[11px]" style={{ color: "var(--sw-warn)" }}>
                          L2 Flags: {JSON.stringify(run.l2_flags)}
                        </div>
                      )}
                      <pre
                        className="sw-mono max-h-48 overflow-auto rounded-lg p-2.5 text-[11px]"
                        style={{ backgroundColor: "var(--sw-surface-2)", color: "var(--sw-muted)" }}
                      >
                        {JSON.stringify(run.reward, null, 2)}
                      </pre>
                    </div>
                  ))}
                </div>
              )}

              {inspectingSolve.trace_attestation && (
                <div className="space-y-1.5">
                  <div className="font-medium" style={{ color: "var(--sw-muted)" }}>
                    轨迹认证摘要（trace_attestation）
                  </div>
                  <pre
                    className="sw-mono max-h-40 overflow-auto rounded-xl p-3 text-[11px]"
                    style={{ backgroundColor: "var(--sw-surface-2)", color: "var(--sw-muted)" }}
                  >
                    {JSON.stringify(inspectingSolve.trace_attestation, null, 2)}
                  </pre>
                </div>
              )}

              {inspectingSolve.verdict && Object.keys(inspectingSolve.verdict).length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-medium" style={{ color: "var(--sw-muted)" }}>
                    判定明细（verdict）
                  </div>
                  <pre
                    className="sw-mono max-h-44 overflow-auto rounded-xl p-3 text-[11px]"
                    style={{ backgroundColor: "var(--sw-surface-2)", color: "var(--sw-muted)" }}
                  >
                    {JSON.stringify(inspectingSolve.verdict, null, 2)}
                  </pre>
                </div>
              )}
            </div>

            <div
              className="flex justify-end gap-2 px-6 py-3.5"
              style={{ borderTop: "1px solid var(--sw-glass-border)" }}
            >
              {canOverride && (
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectingSolve;
                    setInspectingSolve(null);
                    openSolveOverride(target);
                  }}
                  className="sw-btn-glass"
                >
                  覆写此提交
                </button>
              )}
              <button type="button" onClick={() => setInspectingSolve(null)} className="sw-btn-primary">
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightweight Assign / Adjust Member Role Modal */}
      {memberModalOpen && connectCatalog && (() => {
        const connectAppsUrl = `${(
          connectCatalog.issuer ||
          principal.connect_issuer ||
          "https://connect.annealing.cn"
        ).replace(/\/+$/, "")}/apps`;

        const permMap = new Map<string, string>(
          Object.entries(FALLBACK_PERMISSION_META).map(([k, v]) => [k, v.name])
        );
        for (const p of connectCatalog.declared_manifest.permissions) {
          permMap.set(p.key, p.name);
        }
        for (const p of connectCatalog.remote_permissions) {
          permMap.set(p.key, p.name || permMap.get(p.key) || p.key);
        }

        const roleOptions =
          connectCatalog.remote_roles.length > 0
            ? connectCatalog.remote_roles
            : connectCatalog.declared_manifest.roles;

        const previewPerms = Array.from(
          new Set(
            roleOptions
              .filter((r) => selectedRoles.includes(r.key))
              .flatMap((r) => r.permissions ?? [])
          )
        );

        return (
          <div className="sw-modal-backdrop" onClick={() => setMemberModalOpen(false)}>
            <div
              onClick={(e) => e.stopPropagation()}
              className="sw-modal-sheet flex max-h-[86vh] w-full max-w-[540px] flex-col overflow-hidden"
            >
              <div
                className="flex items-center justify-between px-6 py-4"
                style={{ borderBottom: "1px solid var(--sw-glass-border)" }}
              >
                <h3 className="sw-serif text-[18px] font-medium" style={{ color: "var(--sw-ink)" }}>
                  {memberModalEditing ? `调整成员角色 · @${memberModalEditing.username}` : "分配成员角色"}
                </h3>
                <button type="button" onClick={() => setMemberModalOpen(false)} className="sw-btn-sm">
                  关闭
                </button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs">
                {!memberModalEditing && (
                  <div className="space-y-2.5">
                    <form onSubmit={handleSearchConnectUsers} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={userSearchQuery}
                        onChange={(e) => setUserSearchQuery(e.target.value)}
                        placeholder="搜索 Connect 用户名或邮箱..."
                        className="sw-input flex-1"
                      />
                      <button type="submit" className="sw-btn-glass !rounded-xl !py-2 !px-3.5 text-xs">
                        搜索
                      </button>
                    </form>

                    {userCandidates.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {userCandidates.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => setTargetIdentifier(u.username)}
                            className="sw-btn-sm"
                          >
                            @{u.username} ({u.displayName})
                          </button>
                        ))}
                      </div>
                    )}

                    <div>
                      <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                        目标用户（用户名 / 邮箱）*
                      </label>
                      <input
                        type="text"
                        value={targetIdentifier}
                        onChange={(e) => setTargetIdentifier(e.target.value)}
                        placeholder="例如：lzy248"
                        className="sw-input w-full"
                      />
                    </div>
                  </div>
                )}

                <form id="connect-member-role-form" onSubmit={handleUpsertConnectMember} className="space-y-4">
                  <div className="space-y-2">
                    <div className="text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                      勾选平台角色（多选）：
                    </div>
                    <div className="space-y-2">
                      {roleOptions.map((r) => {
                        const checked = selectedRoles.includes(r.key);
                        return (
                          <button
                            key={r.key}
                            type="button"
                            onClick={() =>
                              setSelectedRoles((prev) =>
                                prev.includes(r.key) ? prev.filter((x) => x !== r.key) : [...prev, r.key]
                              )
                            }
                            className="flex w-full items-start justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors"
                            style={{
                              backgroundColor: checked ? "var(--sw-gold-soft)" : "var(--sw-glass-bg)",
                              border: `1px solid ${checked ? "var(--sw-gold)" : "var(--sw-glass-border)"}`,
                            }}
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium" style={{ color: checked ? "var(--sw-gold)" : "var(--sw-ink)" }}>
                                  {checked ? "✓ " : ""}
                                  {r.name}
                                </span>
                                <span className="sw-mono text-[10.5px]" style={{ color: "var(--sw-dim)" }}>
                                  {r.key}
                                </span>
                              </div>
                              <div className="text-[11px] leading-relaxed" style={{ color: "var(--sw-muted)" }}>
                                {(r.permissions ?? []).map((pk) => permMap.get(pk) || pk).join(" · ") || "无权限点"}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Real-time preview of effective permissions */}
                  <div className="sw-well space-y-1.5 p-3.5">
                    <div className="text-[11px] font-medium" style={{ color: "var(--sw-muted)" }}>
                      已选角色涵盖的权限点（{previewPerms.length}）
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {previewPerms.length === 0 ? (
                        <span style={{ color: "var(--sw-dim)" }}>未选择任何角色</span>
                      ) : (
                        previewPerms.map((pk) => (
                          <span
                            key={pk}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px]"
                            style={{ backgroundColor: "var(--sw-ok-soft)", color: "var(--sw-ok)" }}
                          >
                            <span>{permMap.get(pk) || pk}</span>
                            <span className="sw-mono text-[10px] opacity-75">{pk}</span>
                          </span>
                        ))
                      )}
                    </div>
                  </div>

                  {isBreakGlassMode && (
                    <div>
                      <label className="mb-1.5 block text-[11.5px]" style={{ color: "var(--sw-muted)" }}>
                        应急操作人标识 *
                      </label>
                      <input
                        type="text"
                        required
                        value={memberActor}
                        onChange={(e) => setMemberActor(e.target.value)}
                        placeholder="例如：oushigang"
                        className="sw-input w-full"
                      />
                    </div>
                  )}

                  {memberModalError && (
                    <div
                      className="rounded-xl px-3.5 py-2 text-xs"
                      style={{ backgroundColor: "var(--sw-danger-soft)", color: "var(--sw-danger)" }}
                    >
                      {memberModalError}
                    </div>
                  )}

                  <div className="text-[11px]" style={{ color: "var(--sw-dim)" }}>
                    需要单独增减权限点或配置显式拒绝？{" "}
                    <a
                      href={connectAppsUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: "var(--sw-gold)", textDecoration: "underline" }}
                    >
                      前往 Connect 权限台设置 ↗
                    </a>
                  </div>
                </form>
              </div>

              <div
                className="flex justify-end gap-2 px-6 py-3.5"
                style={{ borderTop: "1px solid var(--sw-glass-border)" }}
              >
                <button type="button" onClick={() => setMemberModalOpen(false)} className="sw-btn-glass">
                  取消
                </button>
                <button
                  type="submit"
                  form="connect-member-role-form"
                  disabled={memberSaving}
                  className="sw-btn-primary"
                >
                  {memberSaving ? "保存中..." : "保存角色"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
};
