// Test fixtures only; imported by tests, never by runtime code.

// Synthetic fixture with the same structure as a real truth file (no real data).
export const SYNTHETIC_TRUTH = `# CAREER-SOURCE-OF-TRUTH.md

Last updated: 2026-01-02

# 1. Core profile

**Name:** Jane Example
**Address:** 1 Main Street, Springfield, IL 62701
**Phone:** (555) 000-0000
**Email (canonical, use everywhere):** **jane@example.test** — USER-CONFIRMED
**Portfolio:** jane.example · **GitHub:** github.com/jane · **LinkedIn:** linkedin.com/in/jane
**Citizenship:** U.S. citizen
**Education:** B.S. Computer Science, Example University, May 2026
**GPA:** 3.50

# 3. Paid client work

## A. Widget Tracker

**Classification:** Paid client project
**Ownership:** Sole developer
**Status:** DEPLOYING
**Resume priority:** HIGH
**Evidence:** CODE-VERIFIED + USER-CONFIRMED

### Stack

**Frontend**
- Vue 3

**Backend**
- Express
- PostgreSQL

### Resume-safe claims

Safe:
- Built a widget tracker.

Do not mention:
- the client dispute

# 4. Shared Startup

**Classification:** Co-founded venture
**Ownership:** COLLABORATIVE with a partner
**Status:** Active

## Platform architecture

### Backend
- Kotlin

## Attribution rule

Safe:
- Contributed frontend work.

Do not automatically claim:
- "I built the backend"

# 12. Technical skill inventory

## Strongly supported by recent real projects

Languages:
- TypeScript
- SQL

## Platform exposure / collaborative codebase experience

Through the startup:
- Kotlin
`;

export const SYNTHETIC_PREFS = `## Standing answers (never pause)
- **Work authorization:** Authorized to work in the US. **Sponsorship needed:** No
- **Background check:** Yes
- **Valid driver's license:** ❓ STILL UNANSWERED
## Resume
- Freelance heading must read: **"Freelance Developer (paid work since 2025)"**
## Education dates
**started August 17, 2023**; graduated May 2026 (May 7, 2026)
`;
