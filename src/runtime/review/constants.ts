import { posix as posixPath } from "node:path";
import type {
  FindingAttribution,
  FindingCategory,
  FindingDisposition,
  FindingSeverity,
  FindingSource,
} from "./types.js";

export const MAX_PATCH_BYTES = 128 * 1024;

export const VALID_SOURCES = new Set<FindingSource>([
  "agent",
  "static",
  "arch",
  "red",
  "adversarial",
]);

export const VALID_CATEGORIES = new Set<FindingCategory>([
  "logic",
  "security",
  "concurrency",
  "perf",
  "arch",
  "spec",
  "static",
]);

export const VALID_SEVERITIES = new Set<FindingSeverity>([
  "critical",
  "high",
  "medium",
  "low",
]);

export const VALID_DISPOSITIONS = new Set<FindingDisposition>([
  "confirmed",
  "dismissed",
  "uncertain",
]);

export const VALID_ATTRIBUTIONS = new Set<FindingAttribution>([
  "introduced",
  "preexisting",
  "uncertain",
]);

export const SEVERITY_RANK: Record<FindingSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const DIFF_ID_FIELDS = ["base", "head", "diff_id"] as const;

export const HEADER_SUFFIXES = new Set([
  ".h",
  ".hh",
  ".hpp",
  ".hxx",
  ".H",
  ".inl",
  ".ipp",
  ".tpp",
]);

export const NATIVE_INTERFACE_SUFFIXES = new Set([".aidl", ".hal"]);

export const NATIVE_SOURCE_SUFFIXES = new Set([
  ".c",
  ".cc",
  ".cpp",
  ".cxx",
  ".C",
  ".s",
  ".S",
]);

export const NATIVE_SUFFIXES = new Set([
  ...NATIVE_SOURCE_SUFFIXES,
  ...HEADER_SUFFIXES,
  ...NATIVE_INTERFACE_SUFFIXES,
  ".cmake",
  ".ld",
]);

export const NATIVE_BUILD_NAMES = new Set([
  "Android.bp",
  "Android.mk",
  "Application.mk",
  "CMakeLists.txt",
  "common.mk",
  "qconfig.mk",
  "Makefile",
  "meson.build",
  "BUILD.gn",
  "BUILD.bazel",
  "Kconfig",
  "compile_commands.json",
]);

export const STANDARD_FILE_NAMES = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "CONTRIBUTING.md",
  "CODING_STANDARDS.md",
  "ARCHITECTURE.md",
  ".clang-tidy",
  ".clang-format",
  ".editorconfig",
  "pyproject.toml",
  "ruff.toml",
  ".ruff.toml",
  "mypy.ini",
  "tsconfig.json",
  ".eslintrc",
  ".eslintrc.js",
  ".eslintrc.json",
  ".eslintrc.yml",
  "eslint.config.js",
  "eslint.config.mjs",
  "eslint.config.ts",
  ".semgrep.yml",
  ".semgrep.yaml",
  "Cargo.toml",
  "go.mod",
]);

export const IGNORE_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  ".review",
  ".venv",
  "venv",
  "env",
  "node_modules",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".nuxt",
  "coverage",
]);

export const IGNORE_FILE_PATTERNS: readonly string[] = [
  "*.lock",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "Cargo.lock",
  "poetry.lock",
  "go.sum",
  "*.min.js",
  "*.min.css",
  "*.map",
  "*.snap",
  "*.pb.go",
  "*_pb2.py",
  "*.generated.*",
  "*.png",
  "*.jpg",
  "*.jpeg",
  "*.gif",
  "*.webp",
  "*.ico",
  "*.svg",
  "*.pdf",
  "*.zip",
  "*.tar",
  "*.gz",
  "*.woff",
  "*.woff2",
  "*.ttf",
  "*.exe",
  "*.dll",
  "*.so",
  "*.dylib",
  "*.pyc",
];

export const LANG_BY_EXT: Record<string, string> = {
  ".py": "python",
  ".pyi": "python",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascript",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "typescript",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".kt": "kotlin",
  ".kts": "kotlin",
  ".c": "c",
  ".h": "c",
  ".cc": "cpp",
  ".cpp": "cpp",
  ".cxx": "cpp",
  ".hpp": "cpp",
  ".hh": "cpp",
  ".hxx": "cpp",
  ".inl": "cpp",
  ".ipp": "cpp",
  ".tpp": "cpp",
  ".cs": "csharp",
  ".rb": "ruby",
  ".php": "php",
  ".sql": "sql",
  ".sh": "shell",
  ".bash": "shell",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".toml": "toml",
};

export const CODE_LANGS = new Set([
  "python",
  "javascript",
  "typescript",
  "go",
  "rust",
  "java",
  "kotlin",
  "c",
  "cpp",
  "csharp",
  "ruby",
  "php",
  "sql",
  "shell",
]);

export const PATH_SECURITY_RE =
  /(?:^|[/_.-])(auth|perm|permission|rbac|login|token|secret|crypt|security|oauth|jwt|acl)(?:[/_.-]|$)/i;

export const PATH_CONCURRENCY_RE =
  /(?:^|[/_.-])(queue|worker|lock|sync|ipc|binder|msg|thread|async|store|db)(?:[/_.-]|$)/i;

export const PATH_TBOX_RE =
  /(?:^|[/_.-])(tbox|ota|can|someip|vsomeip|mqtt|power|sleep|wakeup|watchdog)(?:[/_.-]|$)/i;

export const SECURITY_PATTERNS: readonly RegExp[] = [
  /\b(subprocess|os\.system|execSync|child_process|eval|pickle\.loads|yaml\.load|render_template_string)\b/,
  /\b(dangerouslySetInnerHTML|innerHTML|v-html|verify\s*=\s*False|rejectUnauthorized\s*:\s*false)\b/,
  /\b(jwt|oauth|auth|permission|tenant|tenant_id|owner_id|rbac|acl|csrf|cors|password|secret|token|apikey|api_key)\b/i,
  /\b(SELECT|INSERT|UPDATE|DELETE)\b.*\b(FROM|INTO|SET|WHERE)\b/i,
];

export const CONCURRENCY_PATTERNS: readonly RegExp[] = [
  /\b(async\s+def|async\s+function|threading\.|multiprocessing\.|asyncio\.|sync\.Mutex|go\s+\w+\(|tokio::|pthread_mutex|std::mutex|std::atomic)\b/,
  /\b(Mutex|RwLock|Semaphore|MsgSend|MsgReceive|transact|FOR\s+UPDATE|transaction|atomic|idempotent|queue|consumer|worker|celery|kafka|redis)\b/i,
];

export const TBOX_PATTERNS: readonly RegExp[] = [
  /\b(sleep|wakeup|wake_up|power_?(?:on|off|state)|suspend|resume|ota|rollback|can_?fd|someip|vsomeip|mqtt|watchdog)\b/i,
];

export const ERROR_HANDLING_PATTERNS: readonly RegExp[] = [
  /\b(except\b|catch\s*\(|finally\b|goto\s+(?:err|fail|cleanup)|fclose|free\(|delete\b)/,
];

export const PERF_PATTERNS: readonly RegExp[] = [
  /\b(SELECT\s+\*|findAll|fetchall|read_bytes|readFileSync|re\.compile)\b/,
  /\b(cache|lru_cache|batch|pagination|cursor|bulk_create|executemany)\b/i,
];

export const ENTRYPOINT_PATTERNS: readonly RegExp[] = [
  /@(app|router|bp|blueprint)\.(route|get|post|put|patch|delete|websocket)\b/,
  /\b(app|router)\.(get|post|put|patch|delete|use)\s*\(/,
  /\b(http\.HandleFunc|http\.Handle|mux\.Handle|gin\.Default|Echo\(|argparse\.ArgumentParser|click\.command|typer\.Typer)\b/,
  /if\s+__name__\s*==\s*["']__main__["']\s*:/,
  /\bfunc\s+main\s*\(/,
  /\bpublic\s+static\s+void\s+main\s*\(/,
  /\bfn\s+main\s*\(/,
];

export const PREPROCESSOR_RE =
  /^[+-]\s*#\s*(?:if|ifdef|ifndef|elif|else|endif|define|undef)\b/m;

export const PLATFORM_MARKERS: Record<string, RegExp> = {
  qnx: /__QNXNTO__|sys\/neutrino\.h|\bqcc\b|CMAKE_SYSTEM_NAME\s+QNX/,
  android:
    /__ANDROID__|\bandroid-ndk\b|\bjni\.h\b|\blibbinder(?:_ndk)?\b|android\.hardware\./,
  tbox: /\b(vsomeip|someip|can_frame|CANFD|autosar)\b|\.(?:dbc|arxml|fidl)\b/i,
};

export const EXTRA_TARGET_FLAGS = new Set([
  "-fno-exceptions",
  "-fno-rtti",
  "-funsigned-char",
  "-fsigned-char",
  "-fno-strict-aliasing",
  "-m32",
  "-m64",
  "-pthread",
]);

const TEST_DIR_PARTS = new Set(["test", "tests", "__tests__", "spec", "specs"]);
const TEST_FILE_SUFFIXES = [
  "_test.py",
  "_test.go",
  "_test.cpp",
  "_test.c",
  ".test.ts",
  ".test.tsx",
  ".test.js",
  ".test.mjs",
  ".spec.ts",
  ".spec.js",
];

export function isTestPath(relPosix: string): boolean {
  const parts = relPosix.split("/").map((part) => part.toLowerCase());
  const name = parts.at(-1) ?? "";
  return (
    parts.slice(0, -1).some((part) => TEST_DIR_PARTS.has(part)) ||
    name.startsWith("test_") ||
    TEST_FILE_SUFFIXES.some((sfx) => name.endsWith(sfx))
  );
}

export function isHeaderPath(relPosix: string): boolean {
  return HEADER_SUFFIXES.has(posixPath.extname(relPosix));
}

export function isBuildFile(relPosix: string): boolean {
  return (
    NATIVE_BUILD_NAMES.has(posixPath.basename(relPosix)) ||
    relPosix.endsWith(".cmake")
  );
}

export function isNativePath(relPosix: string): boolean {
  return (
    NATIVE_SUFFIXES.has(posixPath.extname(relPosix)) ||
    NATIVE_BUILD_NAMES.has(posixPath.basename(relPosix))
  );
}
