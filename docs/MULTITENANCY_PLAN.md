# Multi-Tenancy Plan

> **Superseded by [`MULTITENANCY_IMPLEMENTATION.md`](./MULTITENANCY_IMPLEMENTATION.md).**
> This page is the original high-level intent. Note the data model is now **building-first**
> (Building is the first-class entity under Company; Project is an optional grouping), and
> isolation is enforced by two layers — application-layer `companyId` injection plus
> PostgreSQL Row-Level Security. See the implementation doc for the authoritative design.

Company
└── Users
└── Projects

Project
└── Documents
└── Rooms
└── Measurements
└── Assets
└── Reports

Rules:

* Users only access projects belonging to their company.
* Company data is isolated from other companies.
* Every project belongs to exactly one company.
* Every user belongs to exactly one company.

Future:

* Multiple inspectors per project.
* Project sharing within company.
* Company-level reporting.
