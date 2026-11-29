# SubSetu — Three-Member GitHub Collaboration & Contribution Tracker

Repository: `https://github.com/dpanchotiya308-cpu/newid`  
Branching Strategy: `main` (protected integration branch) + 3 feature branches.

## Team Allocation (~33.33% Equal Engineering Effort)

| Member | GitHub | Verified Email | Assigned Branch | Module Ownership |
| :--- | :--- | :--- | :--- | :--- |
| **Member 1** | `dpanchotiya308-cpu` | `dpanchotiya308@rku.ac.in` | `feature/member-1-supplier-frontend` | Existing frontend preservation, `ListView.builder` Current Order, Supplier Dashboard, Create/Edit Work Order, Supplier Order Details & Profile, Supplier tests |
| **Member 2** | `Krish192665` | `ksangani114@gmail.com` | `feature/member-2-backend-core` | Backend architecture, SQLite persistent database & migrations, Auth & JWT/RBAC, Models, API routes, Validation, Local file storage, Demo seed infrastructure, Backend tests |
| **Member 3** | `Champion-08` | `mkotecha581@rku.ac.in` | `feature/member-3-workshop-workflows` | Workshop Dashboard & Job Inbox, Accept/Reject workflow, 4-stage production tracking, PoD upload & approval, Material & Scrap Ledger, Financials, Vendor Reliability, Notifications, Workshop tests |

## Contribution Log

| Member | Assigned Tasks | Completed Tasks | Commit References | PR Reference | Files / Modules Contributed | Testing Responsibilities |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Member 1** (`dpanchotiya308-cpu`) | Current Order `ListView.builder`, Supplier Dashboard, Send/Edit Order, Supplier Profile & Details | Phase 1: `WorkOrder` model, `OrderListItemCard`, `OrderFilterBar`, `ListView.builder` Current Order screens | _Pending member push_ | _Pending PR_ | `lib/models/work_order.dart`, `lib/Resources/order_list_item_card.dart`, `lib/Resources/order_filter_bar.dart`, `lib/Supplier/supplier_current_order.dart`, `lib/Bussiness/business_current_order.dart`, `test/current_order_test.dart` | `flutter test test/current_order_test.dart`, Supplier UI & integration tests |
| **Member 2** (`Krish192665`) | Express REST API, SQLite DB & migrations, Auth/RBAC, Storage, Demo Seeding | _In Progress_ | _Pending member push_ | _Pending PR_ | `backend/src/db/`, `backend/src/middleware/`, `backend/src/routes/auth.js`, `backend/src/routes/orders.js`, `backend/src/seed/`, `backend/tests/` | Backend API, Auth, RBAC, DB persistence & validation tests |
| **Member 3** (`Champion-08`) | Workshop Dashboard, Job Inbox, 4-Stage Sync, PoD, Material Ledger, Financials, Reliability, Notifications | _In Progress_ | _Pending member push_ | _Pending PR_ | `backend/src/routes/production.js`, `backend/src/routes/pod.js`, `backend/src/routes/ledger.js`, `backend/src/routes/notifications.js`, `lib/Bussiness/`, `lib/services/` | Workshop E2E workflow tests, PoD & Material Ledger tests |
