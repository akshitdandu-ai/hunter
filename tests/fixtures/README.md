# Test fixtures

Everything in this directory is a **synthetic fixture** written by hand to match the documented response shape of each
public API (Greenhouse Job Board API, Lever Postings API, Ashby Job Postings API, Workable widget, SmartRecruiters Posting
API, RSS 2.0 / Atom 1.0, Brave Search API, yc-oss mirror). Company names are made up.

They prove that our parsers handle the documented shapes. They do **not** prove the live endpoints behave identically —
the build environment had no network access to those hosts. See `docs/DATA_SOURCES.md` for what has and has not been
verified live.
