# Authentication Flow

> **Superseded by [`AUTHENTICATION_ARCHITECTURE.md`](./AUTHENTICATION_ARCHITECTURE.md).**
> This page is the original high-level sketch. Two points are out of date: passwords use
> **Argon2id** (not bcrypt), and sessions use a short-lived JWT access token plus a
> rotating, httpOnly-cookie **refresh token** (not a single client-stored JWT). See the
> architecture doc for the authoritative design.

1. User registers
2. User belongs to a company
3. Password stored using Argon2id hash (project standard — not bcrypt)
4. User logs in
5. Server validates credentials
6. JWT token issued
7. Client stores token
8. Protected routes require valid JWT
9. User can log out
10. Token invalidated on logout

Roles:

* Super Admin
* Company Admin
* Inspector
* Viewer
