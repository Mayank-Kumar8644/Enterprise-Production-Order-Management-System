# Secure Edge Update Proxy

## 1. Context & Objectives

- **Problem Statement:** The mobile application is unable to submit task updates because the database strictly requires an 'authenticated' role for writes [cite:source1], whereas the app currently operates using an 'anonymous' role [cite:source2]. Direct attempts to write data from the client are blocked by security policies [cite:source3].
- **Business Goal:** Enable field workers to reliably sync task progress and completion data to the central database while maintaining a high security posture.
- **Hypothesis:** By introducing a secure server-side proxy that validates requests and performs updates with elevated privileges, we can restore application functionality without exposing sensitive administrative keys to the mobile client [cite:source4].
- **Success Metrics:**
    - 100% success rate for task completion submissions from the mobile app.
    - Zero exposure of administrative (service role) keys in the mobile binary or network traffic.
    - Zero modifications required to existing 'authenticated' Row-Level Security policies.

---

## 2. User Scenarios

- **Scenario: Field Worker Task Completion**
    - **User Intent:** A field worker finishes an assigned task and marks it as "Complete" in the Android app.
    - **Desired Experience:** The app should immediately confirm that the progress is saved. Behind the scenes, the app sends a request to the proxy layer, which verifies the submission and updates the record. The worker should not see any "permission denied" errors, despite the app not having a direct database session [cite:source1, source2].

- **Scenario: Secure Request Validation**
    - **User Intent:** A malicious actor attempts to send a malformed or unauthorized update request to the system.
    - **Desired Experience:** The proxy layer acts as a gatekeeper. It identifies that the request does not meet the necessary validation criteria (e.g., invalid data format or unauthorized IDs) and rejects the update before it ever reaches the database, protecting the integrity of the task records.

---

## 3. Functional Requirements

- **Requirement 1:** The system must provide a dedicated API endpoint (Edge Proxy) that accepts task update requests from the mobile application.
- **Requirement 2:** The proxy must be capable of executing database updates using administrative privileges that bypass standard client-side RLS restrictions [cite:source1].
- **Requirement 3:** The mobile app must transmit its internal identity tokens (e.g., Firebase ID) to the proxy for verification [cite:source5].
- **Requirement 4:** The proxy must perform data validation on the payload (e.g., checking field types and task IDs) before initiating any database write operations.
- **Requirement 5:** The mobile application must be updated to route its data sync logic through this proxy instead of attempting direct table modifications [cite:source3].

---

## 4. Constraints & Guardrails

- **No Client-Side Secrets:** Under no circumstances should administrative or service-level keys be stored or transmitted to the mobile application [cite:source4].
- **Single Purpose:** The proxy must be restricted to processing specific task-related updates rather than acting as a general-purpose database gateway.
- **Latency:** The proxy layer must introduce less than 200ms of additional latency compared to a direct database call to ensure a responsive user experience.
- **Error Handling:** The proxy must return clear, non-sensitive error messages to the mobile app if a validation or database update fails.

---

## 5. Acceptance Criteria

- [ ] The mobile application successfully triggers the proxy endpoint when a user completes a task.
- [ ] Task records in the database are updated correctly even though the mobile client remains 'anonymous' to the database [cite:source2].
- [ ] All administrative keys are managed exclusively on the server side [cite:source4].
- [ ] The proxy rejects requests that do not include the required worker identity information [cite:source5].
- [ ] The database RLS policies remain intact and continue to block unauthorized direct writes from the 'anonymous' role [cite:source1].

# Secure Identity Bridging for Mobile Task Completion

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Logistics workers cannot update task statuses because the mobile app communicates with the database using an anonymous identity, which is blocked by security policies requiring a verified user ID [cite:source1, source4].
- **Business Goal:** Enable reliable field data synchronization while maintaining a high security posture and clear audit trails of which worker updated which record.
- **Hypothesis:** By bridging the existing Firebase login token to the database client [cite:source3], the app will correctly assume the 'authenticated' role, satisfying security policies and allowing data to flow seamlessly [cite:source2].
- **Success Metrics:**
    - Elimination of database '403 Forbidden' errors during task completion.
    - 100% of 'order_items' updates correctly attributed to a valid user ID in the database logs.
    - Zero impact on app startup time or user login friction.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Field Worker Task Completion**
    - **User Intent:** A delivery worker needs to mark an item as "Delivered" or "Updated" while in the field.
    - **Desired Experience:** The worker signs into the app via their Google/Firebase account [cite:source3]. When they tap "Complete Task," the app immediately syncs this change to the cloud database. The worker sees a success confirmation, and the office staff sees the update credited to that specific worker's ID, rather than an anonymous entry [cite:source1].

- **Scenario: Automatic Session Restoration**
    - **User Intent:** A worker re-opens the app after it was closed in the background.
    - **Desired Experience:** The app restores the worker's session automatically. Behind the scenes, the system ensures the database connection is re-authenticated with the current identity token before any background sync tasks run, preventing data loss or sync errors during the transition.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must detect when a user has successfully authenticated via the mobile identity provider.
- **Requirement 2:** The database client must be updated to use the verified user's session as soon as the identity token is available [cite:source2].
- **Requirement 3:** All subsequent database write operations must carry the authenticated user's context to satisfy server-side security rules [cite:source1].
- **Requirement 4:** The bridge must automatically handle token refreshes to ensure the database session does not expire while the app is in use.
- **Requirement 5:** The app must clear the database session context immediately upon user logout to prevent unauthorized access on shared devices.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Security:** High-privilege "service role" keys must never be embedded in the mobile application to bypass security checks [cite:source4].
- **Non-Functional:** The bridging logic must not introduce more than 200ms of latency during the login flow.
- **Scope:** This solution focuses strictly on the client-side identity bridge; it does not involve modifying existing database security policies (RLS) or creating new server-side API endpoints.
- **Reliability:** Data sync must be gracefully paused if the identity bridge fails, rather than attempting to send unauthenticated requests that will be rejected [cite:source1].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Database client transitions from 'anon' to 'authenticated' role immediately after a successful Google Sign-In.
- [ ] Users can successfully perform updates to the task items table without encountering permission errors [cite:source1].
- [ ] Verification that the `auth.uid()` variable is correctly populated in the database context during an update operation.
- [ ] App logs no longer show authentication-related failures during the `mockBackend` sync process.
- [ ] The app remains secure by continuing to use restricted client-side keys rather than administrative keys [cite:source4].

# SQL Policy Adjustment for Anonymous Task Updates

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The mobile application is currently unable to sync task updates to the database because the security policy requires an 'authenticated' role, while the app identifies as 'anon' [cite:source1, source2]. This causes workers to lose progress and prevents the central system from tracking task completion [cite:source3].
- **Business Goal:** Restore the ability for field workers to complete tasks and sync data to the central database immediately, with minimal development effort.
- **Hypothesis:** Relaxing the write policy for the 'anon' role on the order items table will eliminate the synchronization blockage without introducing the security risks of using administrative keys [cite:source4].
- **Success Metrics:**
    - 100% success rate for data sync requests originating from the mobile app worker task flow.
    - Zero code changes required in the mobile application repository.
    - Successful validation that the 'anon' role can only update existing records, preventing blind data injection.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Field Task Completion**
    - **User Intent:** A field worker completes a physical task and marks it as "Done" in the mobile application.
    - **Desired Experience:** The app should immediately and silently sync this change to the cloud database. Even though the worker is logged in via Firebase, the system should allow the update to pass through to the database using the app's default connection [cite:source2, source3]. The worker should see a success confirmation without any "Permission Denied" errors [cite:source1].

- **Scenario: Offline-to-Online Sync**
    - **User Intent:** A worker completes several tasks while in a low-connectivity area and later returns to a stable connection.
    - **Desired Experience:** The mobile app's background sync process attempts to push all pending updates to the database. The database must accept these updates from the anonymous connection session [cite:source3], ensuring that the central records are updated accurately with the worker's progress from earlier in the day.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The database must permit update operations from unauthenticated (anonymous) sessions for the order items table [cite:source1].
- **Requirement 2:** The system must verify that any update request from an anonymous session corresponds to a record that already exists in the database.
- **Requirement 3:** The solution must function without requiring the mobile application to provide or manage a database-specific authentication token [cite:source2].
- **Requirement 4:** The solution must be implemented entirely within the database configuration layer to ensure immediate deployment [cite:source1].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **No Client-Side Code Changes:** This solution must not require any updates to the mobile app's logic, identity management, or synchronization code [cite:source2, source3].
- **Service Role Prohibition:** The mobile application is strictly forbidden from using administrative or service-level keys to bypass security [cite:source4].
- **Scoped Access:** The relaxation of policies must be limited to the specific tables and operations required for task completion (updates), rather than granting broad read/write access to all tables.
- **No Identity Bridging:** Unlike sibling options, this solution does not attempt to link Firebase identities to database roles; it treats the mobile app as a trusted anonymous client.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The database accepts 'UPDATE' commands on the order items table from an anonymous connection role [cite:source1].
- [ ] The mobile application's background sync process completes without triggering 401 Unauthorized or 403 Forbidden errors [cite:source3].
- [ ] The 'anon' role is still prohibited from deleting records or inserting arbitrary new records without appropriate validation.
- [ ] No changes to the mobile application's initialization or authentication provider are required for success [cite:source2].
- [ ] The solution is deployed using the existing database migration framework [cite:source1].

# Robust Multi-Variant Matching

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Manufacturing workers frequently experience "No indubindu_order_items row was updated" errors because the system fails to match scanned barcodes containing suffixes (like -KK or ::KK) with their database records, which often use canonical IDs or different suffix conventions [cite:source2, source3].
- **Business Goal:** Minimize worker downtime and data entry errors by ensuring 100% scan reliability across all hardware types and piece-tracking scenarios.
- **Hypothesis:** By querying for all possible valid variants of a barcode simultaneously (multi-variant matching), we will eliminate lookup misses caused by inconsistent suffix formatting [cite:source1].
- **Success Metrics:**
    - 0% recurrence of the "No row updated" error during valid item scans [cite:source2].
    - < 500ms latency for barcode-to-item resolution despite the expanded search criteria.
    - 100% consistency in item identification between the Mobile Scanner and the Web Admin dashboard [cite:source5, source9].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The High-Volume Scanner**
    - **User Intent:** A worker scans a high volume of items using a hardware scanner that automatically appends piece-specific suffixes (e.g., `-KP`).
    - **Desired Experience:** The system immediately recognizes the scan as the base item, updates the stage in the database, and provides positive feedback without requiring the worker to re-scan or manually strip the suffix [cite:source1, source8].
- **Scenario: Cross-Station Piece Tracking**
    - **User Intent:** A worker scans an item that was previously identified with a `::KK` suffix at a different station, but their current scanner uses a standard hyphen `-KK`.
    - **Desired Experience:** The system resolves both variants to the same canonical identity, ensuring that the item's history and current status remain synchronized across the manufacturing floor [cite:source1, source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must generate a comprehensive list of all valid identifier variants (canonical, double-colon suffix, and hyphenated suffix) for any scanned barcode [cite:source1].
- **Requirement 2:** Database lookups must search for all generated variants in a single operation rather than performing sequential retries [cite:source2, source6].
- **Requirement 3:** Matching logic must be standardized across the local mobile application cache and the remote persistent database [cite:source3, source7].
- **Requirement 4:** The system must treat `-` and `::` as interchangeable piece separators during the validation and matching phases [cite:source4, source8].
- **Requirement 5:** Item identification must be consistent across manufacturing (mobile) and administrative (web) platforms [cite:source5, source9].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Uniqueness Integrity:** Multi-variant matching must not violate existing database uniqueness constraints; only one canonical record should ever match the generated variant set [cite:source6, source11].
- **Performance:** Multi-variant queries must use indexed lookups (e.g., IN clauses) rather than wildcard or pattern matching to maintain sub-second response times.
- **Scope:** This solution focuses exclusively on barcode/identity resolution and does not address physical label printing or hardware configuration changes.
- **Error Handling:** If no variant matches any record, the system must provide a clear "Item Not Found" message rather than a generic synchronization error [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Scanning `ITEM-123`, `ITEM-123-KK`, and `ITEM-123::KK` all resolve to the same database record [cite:source1, source2].
- [ ] The system performs a single multi-target database query rather than multiple fallback attempts [cite:source6].
- [ ] Local memory lookups in the mobile app return the same item as direct database queries [cite:source3, source7].
- [ ] Validation logic correctly accepts hyphenated suffixes even if the internal record stores them with double colons [cite:source4, source8].
- [ ] Administrative views correctly display the history for an item regardless of which variant was used during the scanning process [cite:source5, source10].

# Unified Backend Barcode Resolution

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** When workers scan QR codes with piece suffixes (e.g., ::KK), the system fails to persist updates to the database because it queries for the raw, un-normalized barcode string, resulting in a "No row updated" error [cite:source1][cite:source6].
- **Business Goal:** Improve data integrity and worker throughput by ensuring that item identity is correctly resolved regardless of the suffix format used on the physical label [cite:source6].
- **Hypothesis:** Consolidating the barcode normalization logic so it is applied *before* lookups in both memory and the database will eliminate resolution failures caused by suffix mismatches [cite:source1][cite:source2].
- **Success Metrics:**
    - 0% occurrence of "No indubindu_order_items row was updated" errors for valid item scans.
    - Consistent item resolution behavior between the mobile application's local cache and the remote database [cite:source2].
    - Successful processing of barcodes using both `-` and `::` suffix separators [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Scanning Piece-Specific Labels**
    - **User Intent:** A manufacturing worker scans a label for a specific piece of an order (e.g., "ORDER-123-KK").
    - **Desired Experience:** The system immediately recognizes "ORDER-123-KK" as the canonical item "ORDER-123". The worker sees the item status update in the app, and the change is successfully saved to the backend database without errors [cite:source5][cite:source6].
- **Scenario: Resolving Format Variances**
    - **User Intent:** A worker scans a barcode that uses a legacy or different separator format (e.g., "ITEM::KP" instead of "ITEM-KP").
    - **Desired Experience:** The system handles the separator variation transparently. The backend normalization logic treats both formats as equivalent, successfully matching the scan to the intended record in both local memory and the database sync [cite:source3][cite:source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must pre-emptively normalize all scanned barcodes by stripping suffixes before initiating any search query (local or remote) [cite:source1].
- **Requirement 2:** Use a unified set of normalization rules for both memory-based lookups and database synchronization to ensure cross-layer consistency [cite:source2][cite:source7].
- **Requirement 3:** Support multiple suffix delimiters (including `-` and `::`) to ensure compatibility with different scanner outputs and labeling standards [cite:source3][cite:source4].
- **Requirement 4:** Validation guards (which verify if a scan is valid for a given item) must perform comparisons using normalized values to prevent false rejection of valid scans [cite:source3].
- **Requirement 5:** The normalization process must be non-destructive to the original scan data for logging purposes while using the "clean" version for all identity resolution.

---

## 4. Constraints & Guardrails
- **Uniqueness Preservation:** The normalization logic must not result in collisions that would violate database-level unique constraints for barcodes [cite:source11].
- **Performance:** Normalization must occur in-memory prior to the query to avoid complex SQL transformations that could degrade database performance [cite:source1].
- **Scope:** This solution focuses on identity resolution for existing items; it does not address the creation of new items with duplicate barcodes.
- **Backward Compatibility:** Existing items stored without suffixes must remain resolvable by their exact barcode string.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A scan containing a suffix (e.g., `-KK`) successfully triggers a database update even if the database record only contains the canonical ID [cite:source1].
- [ ] Lookups performed against the application's local memory return the same result as lookups performed against the remote database for the same suffixed token [cite:source2].
- [ ] Scans using `::` separators are correctly identified and processed by the system validation guards [cite:source3].
- [ ] The "No row updated" error is no longer triggered during the standard item assignment and stage transition workflow [cite:source6].
- [ ] UI feedback correctly reflects the successful database persistence of the scan [cite:source5].

# Targeted Persistence Normalization

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** When workers scan QR codes with piece suffixes (e.g., ::KK or -KP), the system fails to update the database record because the lookup query uses the raw barcode, while the database only recognizes the canonical version [cite:context, cf_006].
- **Business Goal:** Ensure accurate production tracking and eliminate data discrepancies between the factory floor and the web-based management dashboard [cite:context].
- **Hypothesis:** Normalizing the scanned barcode immediately before the database synchronization query will resolve the persistence failure without requiring a complex overhaul of the entire application state [cite:cf_006, option_1].
- **Success Metrics:**
    - Zero reported instances of the "No row updated" error during valid barcode scans.
    - 100% match rate between factory scans (including suffixed variants) and database record updates.
    - No performance degradation in the synchronization flow between the mobile app and Supabase [cite:cf_002].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Scanning a Piece-Specific QR Code**
    - **User Intent:** A worker scans a specific piece (e.g., ITEM-001-KK) to mark it as "Completed" in the current stage.
    - **Desired Experience:** The app should immediately recognize the scan, and the background synchronization process should successfully map that piece-specific tag back to the main item record in the database, updating the status for both the worker and the management team [cite:cf_005].
- **Scenario: Resolving Hardware Variances**
    - **User Intent:** A worker uses a third-party scanner that outputs a hyphen suffix (-KK) instead of the internal colon format (::KK).
    - **Desired Experience:** The system should remain resilient to these format variances during the database update phase by stripping the suffix entirely before attempting to locate the row in the remote database [cite:cf_005, cf_006].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must identify and remove piece-specific identifiers (such as KK, KP, or other stage indicators) from a scanned barcode before querying the remote database [cite:cf_005].
- **Requirement 2:** The normalization must occur as a pre-processing step for the database update query, ensuring the query searches for the canonical item ID [cite:cf_006].
- **Requirement 3:** The persistence logic must support multiple suffix formats, including both hyphens and colons, to maintain compatibility with different scanning hardware [cite:cf_005].
- **Requirement 4:** (Isolation) This fix must be applied specifically to the database persistence layer to minimize risk to other parts of the application, such as UI display or memory-based lookups [cite:option_1, option_2].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Constraint 1:** The solution must not modify the original barcode stored in the user's local application memory; normalization is strictly for the database lookup phase [cite:option_1].
- **Constraint 2:** The synchronization must remain atomic; if the normalized lookup fails to find a record, the system should follow existing error-handling and refresh protocols [cite:cf_002].
- **Constraint 3:** No changes should be made to the database schema or the unique index constraints on the barcode column [cite:cf_011].
- **Exclusion:** Updating the memory-based item lookup logic or UI validation is out of scope for this specific "Targeted" approach [cite:option_1, option_2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A barcode scan containing `::KK` successfully updates the base item record in the remote database.
- [ ] A barcode scan containing `-KP` (hyphen variant) successfully updates the base item record in the remote database.
- [ ] The "No indubindu_order_items row was updated" error is no longer triggered by suffix mismatches during synchronization [cite:context].
- [ ] Scans of canonical barcodes (those without suffixes) continue to update the database correctly without regression.
- [ ] The web dashboard reflects status changes made via suffixed scans in real-time [cite:cf_002].

# Materialized Metrics & Summary Tables

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The administration dashboard relies on real-time scans of historical order data to calculate current inventory and wage categories, leading to performance degradation and 10-second timeouts as the database grows [cite:source1, source2].
- **Business Goal:** Ensure the administrative platform remains scalable and responsive by decoupling daily reporting metrics from raw historical logs.
- **Hypothesis:** By introducing a persistent summary layer for pre-calculated metrics, we can achieve sub-second response times for core dashboards regardless of the total number of orders in the system [cite:source2, source3].
- **Success Metrics:**
    - Inventory and Wage API response times reduced by >90% for large datasets.
    - Zero statement timeouts reported on the inventory dashboard [cite:source1].
    - Elimination of client-side data "bucketing" or manual deduplication for high-volume metrics [cite:source4].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-time Inventory Audit**
    - **User Intent:** An inventory manager needs to see the current stock levels across all product variants to make restocking decisions.
    - **Desired Experience:** Upon opening the inventory view, the numbers load instantly. The system does not hang while recalculating levels from years of history; instead, it simply displays the pre-calculated "current state" which has been updated as orders were fulfilled [cite:source2, source5].

- **Scenario: High-Volume Wage Reporting**
    - **User Intent:** A payroll administrator needs to view the list of unique product categories that qualified for wages during the last quarter.
    - **Desired Experience:** The administrator selects the date range and immediately sees a deduplicated list of categories. The system retrieves this from a specialized index or summary table rather than downloading every individual order item to perform deduplication in the browser [cite:source3, source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must maintain a persistent "Current Stock" record for every product variant that reflects the net result of all historical transactions.
- **Requirement 2:** The system must maintain a deduplicated registry of active wage/product categories to avoid redundant scans of the order history [cite:source3].
- **Requirement 3:** Summary data must be updated automatically whenever an order is created, modified, or cancelled to ensure data consistency.
- **Requirement 4:** Dashboard interfaces must retrieve data exclusively from the summary layer rather than performing aggregate calculations on raw transaction tables [cite:source2].
- **Requirement 5:** The system must support a "Rebuild" mechanism to re-synchronize summary tables from raw data in the event of a data integrity discrepancy.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Consistency:** The summary layer must be consistent with raw order data within a maximum window of 5 seconds.
- **Write Performance:** The overhead of updating summary tables during order creation must not exceed 200ms to avoid impacting the checkout experience.
- **Pagination Support:** While the summary layer provides totals, the system must still support drill-downs into historical records using optimized pagination [cite:source1].
- **No PII in Summaries:** Summary tables should only store metrics and identifiers, not sensitive customer information.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The inventory dashboard loads in <500ms even when 100,000+ historical order items exist [cite:source2].
- [ ] The wage category list is retrieved via a single-row-per-category query rather than an unfiltered full-table scan [cite:source3].
- [ ] A new order successfully increments/decrements the summary stock levels immediately upon completion.
- [ ] The application no longer performs manual JS-side loops to bucket or group large quantities of order data [cite:source4].
- [ ] Database resource usage (CPU/Memory) during dashboard loads is reduced significantly compared to the current "select all" approach [cite:source5].

# High-Performance Data Processing & Paginated Views

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Current administrative views for inventory and wages are becoming unusable due to unfiltered table scans and in-memory data processing that trigger database timeouts as the order history grows [cite:source1, source2].
- **Business Goal:** Ensure the administrative dashboard remains performant and reliable for high-volume operations, preventing system stalls during critical inventory checks or wage calculations.
- **Hypothesis:** Moving complex data transformations to the database layer (RPCs) and enforcing UI-driven pagination will eliminate the linear performance degradation caused by "full scan" patterns [cite:source2, source3].
- **Success Metrics:**
    - Elimination of 504 Gateway Timeouts on `/api/inventory` and `/api/wages` routes.
    - Dashboard views load initial results in under 3 seconds regardless of total record count.
    - Database memory usage per request reduced by shifting filtering and deduplication to the query level.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Efficient Inventory Auditing**
    - **User Intent:** An inventory manager needs to check current stock levels derived from recent order history.
    - **Desired Experience:** Instead of waiting for the system to scan thousands of historical rows in the background [cite:source2], the manager sees a paginated list immediately. As they navigate through pages, only the necessary slice of data is computed on the fly, ensuring the UI never freezes or times out within the 10-second window [cite:source5].
- **Scenario: Streamlined Wage Type Management**
    - **User Intent:** An administrator needs to view a unique list of product types to configure wage rules.
    - **Desired Experience:** The system provides a clean, deduplicated list of product types directly from the server. The admin doesn't experience the lag previously caused by the application pulling every single order item just to find unique names [cite:source1].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must compute inventory levels and wage categories using server-side logic rather than fetching raw data for client-side processing [cite:source1, source2, source3].
- **Requirement 2:** All data-heavy management views must implement page-based navigation (e.g., 50 items per page) to prevent fetching more data than can be displayed.
- **Requirement 3:** The system must utilize optimized database procedures for complex aggregations, leveraging the existing architecture for high-performance data operations [cite:source4].
- **Requirement 4:** Filter and search operations must be executed at the database level so that only matching records are transferred over the network.
- **Requirement 5:** Global unique lists (e.g., product types) must be generated using efficient server-side deduplication rather than full-table retrieval [cite:source1].

---

## 4. Constraints & Guardrails
- **Timeouts:** All data processing operations must complete within 10 seconds to avoid client-side connection drops [cite:source5].
- **Batch Limits:** Individual data requests must not exceed 1000 rows, adhering to established API safety limits [cite:source5].
- **Structural Consistency:** The solution must use the existing database infrastructure for logic offloading, ensuring consistency with current administrative bulk-actions [cite:source4].
- **Scope Exclusion:** This solution does not include the creation of new persistent summary tables (Materialized Views); it focuses on optimizing on-demand calculations and fetching strategies.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The `/api/inventory` route returns data for a specific page without scanning the entire historical dataset [cite:source2].
- [ ] The `/api/wages` route provides a distinct list of product types without performing an unfiltered select of all items [cite:source1].
- [ ] Dashboard components no longer perform JS-side bucketing of large datasets; data arrives pre-structured from the server [cite:source3].
- [ ] Navigation between pages in the administrative views remains responsive ( < 1s latency between page clicks).
- [ ] Error handling is implemented to catch and report if a paginated request fails to meet the 10-second timeout [cite:source5].

# Targeted SQL & Column Optimization

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Critical administrative routes are performing inefficient full-table scans and in-memory processing of entire order histories, leading to slow load times and frequent request timeouts [cite:source4].
- **Business Goal:** Ensure the operational stability of the wage management and inventory tracking features by reducing the technical overhead of data fetching.
- **Hypothesis:** By implementing precise database queries (selecting only required columns and performing de-duplication at the source), we can eliminate immediate timeouts without a full architectural redesign.
- **Success Metrics:**
    - API response time for the Wages product-type list remains under 1 second [cite:source1].
    - Inventory catalog requests avoid the 10-second client-side timeout [cite:source3].
    - Database query logs show a 0% failure rate for 'Statement Timeout' errors on the `/api/wages` and `/api/inventory` endpoints.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Wage Category Selection**
    - **User Intent:** An administrator wants to see a list of unique product types to configure wage rates.
    - **Desired Experience:** The administrator clicks the category dropdown and sees the list immediately. The system should not hang or crash even if there are hundreds of thousands of historical orders, because it is only retrieving the unique names rather than every historical record [cite:source1].

- **Scenario: Inventory Catalog Review**
    - **User Intent:** An inventory manager needs to check current stock levels across all variants.
    - **Desired Experience:** The list loads smoothly without "Request Failed" errors. The system efficiently fetches only the IDs and stock counts needed for the current view, staying within safe data transfer limits [cite:source2, source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must use database-native unique identification (de-duplication) for retrieving category and product type lists [cite:source1].
- **Requirement 2:** All data fetching for the inventory catalog must specify exact attributes required for display instead of retrieving entire object records [cite:source2].
- **Requirement 3:** Database queries must incorporate existing row limits to prevent unbounded data fetching that triggers safety failures [cite:source3].
- **Requirement 4:** Data processing that reduces result set size (filtering, distinct counts) must occur before data is sent to the application server.

---

## 4. Constraints & Guardrails
- **Scope Limitation:** This solution does not include introducing new summary tables or materialized views (handled in separate L-size proposal).
- **Interface Stability:** Changes must be restricted to the data-fetching layer; the API response structure must remain unchanged to avoid breaking existing UI components.
- **Logic Preservation:** Optimizations must not alter the calculation logic for inventory levels or wage totals; only the *efficiency* of the retrieval is in scope.
- **Technology Constraint:** No new database drivers or external caching layers are to be introduced in this small-size fix.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The Wages API no longer fetches individual order rows to generate a list of unique product types [cite:source1].
- [ ] Inventory catalog queries explicitly request named columns instead of using global wildcards [cite:source2].
- [ ] Both the Wages and Inventory endpoints successfully return data within the 1000-row system limit without error [cite:source3].
- [ ] End-to-end testing confirms that inventory counts displayed to the user remain identical to the pre-optimization state.
- [ ] Dashboard load times are verified to be under the 10-second threshold in a production-like environment with large datasets [cite:source3].

# Local-First Verification Engine

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Current session validation relies on a slow remote fallback path that introduces significant latency (up to 2 seconds) when local verification fails or credentials are misconfigured [cite:source1][cite:source2].
- **Business Goal:** Provide a "zero-latency" feel for administrators accessing the dashboard by ensuring all authentication checks are performed locally on the server.
- **Hypothesis:** By eliminating the remote Identity Toolkit fallback and hardening the local RSA verification engine, we can reduce average dashboard load times by over 500ms for users experiencing fallback triggers [cite:source3].
- **Success Metrics:**
    - Zero (0) calls made to the Google Identity Toolkit `accounts:lookup` API during standard operations.
    - P99 session verification latency under 50ms.
    - 0% increase in authentication errors following the removal of the remote fallback path.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Dashboard Access**
    - **User Intent:** An administrator opens the web-admin dashboard to manage users.
    - **Desired Experience:** The system instantly validates their session using cached local keys. There is no perceived "hang" or loading spinner during the authentication phase, even if the primary admin credentials have minor configuration gaps that previously triggered slow lookups [cite:source2].
- **Scenario: Robust Key Rotation**
    - **User Intent:** A user logs in exactly when Google rotates its public security keys.
    - **Desired Experience:** The engine uses its tiered cache to identify that local keys are stale and fetches the new set in a non-blocking or highly optimized manner [cite:source4]. The user experience remains fast, and the system does not fall back to the slow remote API just because a key changed.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must perform all session token validations using local RSA signature verification exclusively [cite:source3].
- **Requirement 2:** The remote Identity Toolkit API fallback path must be completely removed from the production authentication flow [cite:source1].
- **Requirement 3:** The engine must implement a tiered in-memory cache for public keys with proactive background refreshing to prevent "cold start" latency [cite:source4].
- **Requirement 4:** The system must implement a "fail-fast" policy; if a token cannot be verified locally, it must be rejected immediately rather than attempting secondary remote lookups [cite:source2].
- **Requirement 5:** The engine must provide detailed internal logging for verification failures (e.g., expired vs. invalid signature) to assist in debugging without needing remote API feedback.

---

## 4. Constraints & Guardrails
- **Security Parity:** The local-first engine must support the full RS256 signature standard to ensure no degradation in security posture compared to the Admin SDK [cite:source3].
- **Performance Budget:** Session verification must never exceed 50ms, regardless of cache state.
- **Availability:** The system must gracefully handle temporary unavailability of the external key metadata service by serving from an expired cache for a limited grace period.
- **Scope:** This redesign is limited to the server-side verification engine; changes to the client-side login UI are out of scope.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The slow remote fallback path is physically removed from the codebase and cannot be triggered [cite:source1].
- [ ] Session verification successfully validates standard Firebase ID tokens using only local resources [cite:source3].
- [ ] The tiered cache successfully refreshes keys before they expire according to provider metadata [cite:source4].
- [ ] Authentication latency remains consistent (under 50ms) across 1,000 consecutive requests.
- [ ] System correctly rejects expired or malformed tokens without attempting any network calls to the Identity Toolkit [cite:source2].

# Server-Side Token Caching

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users experience significant intermittent delays (up to 2 seconds) because the system frequently falls back to a slow remote API for session validation when local verification fails [cite:source1].
- **Business Goal:** Improve the perceived performance and reliability of the web-admin dashboard for internal stakeholders.
- **Hypothesis:** Implementing a session-level cache for validation results will bypass the slow verification path for 95% of active user requests, leading to a snappier administrative experience.
- **Success Metrics:**
    - Reduction in P95 dashboard load times from >2000ms to <150ms for active sessions.
    - Elimination of redundant remote Identity Toolkit API calls for already-validated users [cite:source1].
    - Zero security regressions related to token expiration or revocation.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The High-Frequency Administrator**
    - **User Intent:** An administrator needs to perform several rapid updates across different pages of the management console.
    - **Desired Experience:** After the initial login—which may take slightly longer—every subsequent page transition or form submission feels instantaneous. The system remembers the user's validated status locally, avoiding the "spinning wheel" typically associated with remote credential checks [cite:source1, source2].

- **Scenario: Seamless Session Continuity**
    - **User Intent:** A user returns to an open dashboard tab after a short break to continue their work.
    - **Desired Experience:** Upon clicking a navigation link, the page loads immediately without a re-authentication delay. Because the server has cached the valid session state from 10 minutes ago, it doesn't need to re-verify signatures or reach out to external services [cite:source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must maintain a high-speed, server-resident cache that maps valid session tokens to their verification status.
- **Requirement 2:** Each cache entry must include a TTL (Time-To-Live) that is strictly bound to the original token's expiration date.
- **Requirement 3:** When a request is received, the system must check the cache before attempting either the local RSA verification or the remote fallback API [cite:source2, source1].
- **Requirement 4:** The cache must be automatically invalidated if a user explicitly logs out or if the server detects a security anomaly.
- **Requirement 5:** The caching layer must support unique keys per user/session to prevent cross-account authorization errors.

---

## 4. Constraints & Guardrails
- **Security Priority:** Cached session data must never persist longer than the original JWT expiration provided by the authentication provider.
- **Memory Safety:** The cache must implement a least-recently-used (LRU) eviction policy or a maximum size limit to prevent server memory exhaustion.
- **Scope Limitation:** This feature is focused on optimizing *valid* sessions; it is not intended to fix underlying configuration issues with service accounts or public key fetching [cite:source3].
- **No PII Persistence:** The cache should store the verification *result* and minimal metadata, avoiding the storage of sensitive user profile data in unencrypted memory.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The system successfully serves repeated authentication checks from the cache without hitting the Identity Toolkit API [cite:source1].
- [ ] Latency for a cached session check is measured at <10ms, significantly faster than the RSA check [cite:source2].
- [ ] Session tokens are automatically purged from the cache the moment they expire according to their timestamp.
- [ ] High-volume load testing confirms that the in-memory cache does not cause server instability or memory leaks.
- [ ] Administrative logs confirm a drastic reduction in "fallback" events for returning users.

# Configuration & Local Path Hardening

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The administration dashboard currently suffers from intermittent but severe latency (up to 2 seconds) during login and navigation because the system frequently defaults to a slow remote fallback when local session verification fails or is misconfigured [cite:source5, source6].
- **Business Goal:** Improve the perceived performance and reliability of the internal admin tools by ensuring authentication is nearly instantaneous.
- **Hypothesis:** Hardening the existing configuration and local verification paths will allow 99% of requests to bypass the slow remote API, reducing average authentication latency by over 90%.
- **Success Metrics:**
    - 95th percentile (P95) authentication latency remains under 50ms.
    - 90% reduction in calls to the Google Identity Toolkit API (the "slow path") [cite:source5].
    - Zero "Authentication Configuration Error" reports from developers during local setup.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Rapid Admin Navigation**
    - **User Intent:** An administrator needs to perform multiple updates across several dashboard pages in quick succession.
    - **Desired Experience:** Every page load feels immediate. The system validates their session locally using cached keys [cite:source3, source4], avoiding the 500-2000ms "hang" that previously occurred when the system reached out to external Google APIs for every validation [cite:source6].
- **Scenario: Environment Troubleshooting**
    - **User Intent:** A developer is setting up a new environment or staging server and needs to verify Firebase connectivity.
    - **Desired Experience:** If the Firebase service account credentials are incomplete or incorrectly formatted, the system provides a clear, immediate error during startup [cite:source1]. This prevents the system from entering a degraded state where it silently relies on the slow fallback path due to missing primary credentials.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must validate all required Firebase authentication environment variables (JSON credentials or individual keys) at application startup [cite:source1].
- **Requirement 2:** Local RSA verification must be hardened to support all valid RS256 signatures provided by Firebase, ensuring the "medium path" is the primary successful path [cite:source4].
- **Requirement 3:** The public key fetching mechanism must include automated retry logic to ensure that transient network issues do not cause the local key cache to remain empty [cite:source2, source3].
- **Requirement 4:** Implement comprehensive logging that triggers whenever the system is forced to use the slow remote fallback, specifying the reason (e.g., "key expired", "config missing", "invalid local signature") [cite:source5].
- **Requirement 5:** The system must refresh the local public key cache proactively before expiration to ensure zero-downtime key rotation [cite:source3].

---

## 4. Constraints & Guardrails
- **No New Infrastructure:** This solution must not introduce external caching layers like Redis or Memcached; it must remain self-contained within the existing application environment.
- **Security Parity:** Local verification must adhere to the same cryptographic standards as the Google Admin SDK to ensure no degradation in security posture [cite:source4].
- **No API Redesign:** This project focuses on fixing existing paths; it should not involve a full redesign of the authentication engine or session management logic.
- **Compliance:** All authentication logging must omit sensitive data such as actual token strings or private key contents.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The application fails to start and provides a descriptive error if required Firebase credentials are missing from the environment [cite:source1].
- [ ] Performance testing confirms that a valid session token is verified in under 20ms under normal operating conditions [cite:source4].
- [ ] Public keys are successfully retrieved from the Google metadata service and stored in-memory [cite:source2].
- [ ] The cache refresh logic correctly interprets the `Cache-Control` header to manage key expiration [cite:source3].
- [ ] Logs confirm that the system only falls back to the Identity Toolkit API in extreme edge cases (e.g., service account revokes) rather than standard operations [cite:source5, source6].

# Durable State-Driven Sync

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current dashboard relies on ephemeral "fire-and-forget" signals that frequently fail due to race conditions or silent connection drops, forcing Admins to manually refresh to see accurate worker status [cite:source1, source4].
- **Business Goal:** Ensure the Web Admin provides a reliable, real-time ground truth of operations without requiring user intervention, increasing trust in the digital dispatch system.
- **Hypothesis:** By moving from signal-based updates to a durable state-driven sync log, we can guarantee that every update is eventually delivered to the dashboard, regardless of when the client connects or if a transient error occurs [cite:source3].
- **Success Metrics:**
    - 0% reported instances of "data stale" requiring manual refresh.
    - 100% delivery rate for worker status updates to active dashboard sessions.
    - Dashboard achieves data parity within 2 seconds of a client re-establishing a lost connection.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Monitoring in Unstable Networks**
    - **User Intent:** An Admin monitors field workers from a mobile workstation with intermittent Wi-Fi.
    - **Desired Experience:** When the Wi-Fi drops, the dashboard stays in its last known state. As soon as the connection returns, the system automatically fetches any missed status changes from the durable log and updates the UI instantly without the Admin noticing a "stale" state or needing to reload [cite:source2, source3].

- **Scenario: High-Volume Operational Dispatch**
    - **User Intent:** An Admin manages 50+ workers during a peak shift where updates occur every few seconds.
    - **Desired Experience:** Instead of individual signals potentially being lost in the noise or arriving out of order [cite:source1], the dashboard subscribes to a consistent stream of database changes. The UI reflects the true state of the database at all times, ensuring dispatch decisions are made on current data.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must record every task mutation (status change, assignment) into a persistent database log to prevent data loss during signal failures [cite:source1].
- **Requirement 2:** The dashboard must automatically detect connection loss and initiate a "catch-up" sync upon restoration to retrieve missed updates [cite:source3].
- **Requirement 3:** Real-time updates must be driven by database state changes (CDC) rather than application-layer broadcasts to ensure the UI matches the actual data [cite:source1, source2].
- **Requirement 4:** The dashboard must manage its own subscription lifecycle, ensuring it is ready to receive updates before displaying the initial data set to the user [cite:source2].
- **Requirement 5:** The system must provide a visual indicator of the "Sync Status" to inform the Admin if they are viewing live or potentially delayed data.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Privacy:** The sync log must respect all existing data access permissions; an Admin should only receive updates for workers they are authorized to view.
- **Performance:** The synchronization logic must handle up to 100 concurrent worker updates per minute without degrading dashboard responsiveness.
- **Storage Management:** Persistent sync logs should have an automated cleanup policy (e.g., records older than 24 hours are purged) to prevent unbounded database growth.
- **UI Stability:** The dashboard should use smart reconciliation to prevent UI "flicker" when catching up on a batch of missed updates.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard successfully updates its state when a worker mutation occurs, even if the worker app experiences a brief network hiccup during transmission [cite:source1].
- [ ] If the Admin's browser tab is backgrounded for 10 minutes and then focused, it automatically reconciles any changes made during that period [cite:source2].
- [ ] The system recovers gracefully from database connection timeouts without requiring a full page reload [cite:source3].
- [ ] Verification that all task updates are visible in the dashboard within 1 second of the database transaction being committed.
- [ ] The Admin can view a "Connected" status indicator that confirms the real-time sync is active.

# API-Proxy Broadcast Gateway

## 1. Context & Objectives

- **Problem Statement:** The current real-time refresh system is unreliable because the mobile app attempts to send signals before a connection is fully established, causing updates to be lost [cite:source1]. Simultaneously, the admin dashboard lacks the resilience to recover from transient connection drops or initialization delays [cite:source3, source4].
- **Business Goal:** Ensure the Web Admin dashboard provides an accurate, real-time view of field operations to prevent dispatching errors and reduce manual administrative overhead.
- **Hypothesis:** Centralizing the broadcast logic on the server—which maintains a more stable connection—and upgrading the dashboard to use a managed synchronization lifecycle will eliminate 100% of the current signal loss issues.
- **Success Metrics:**
    - 0% signal loss rate between mobile mutations and dashboard updates.
    - 50% reduction in connection churn for active dashboard sessions [cite:source5].
    - Positive validation from admins regarding real-time data accuracy.

---

## 2. User Scenarios

- **Scenario: Real-Time Progress Tracking**
    - **User Intent:** An Admin monitors the dashboard to see when a worker completes a high-priority task.
    - **Desired Experience:** When the worker submits an update on the mobile app, the mutation triggers a server-side broadcast [cite:source6]. The server verifies the signal and relays it to the dashboard. The dashboard, maintaining a resilient connection, receives the signal immediately and updates the UI without the Admin needing to press 'Refresh'.

- **Scenario: Recovering from Network Instability**
    - **User Intent:** An Admin is viewing the dashboard on a laptop with an unstable office Wi-Fi connection.
    - **Desired Experience:** If the connection to the real-time service drops, the managed synchronization hook detects the 'closed' or 'error' status [cite:source3]. It automatically attempts to re-establish the subscription once the network is restored, ensuring no updates are missed once the dashboard is back online, rather than failing silently [cite:source4].

---

## 3. Functional Requirements

- **Requirement 1:** The system must deprecate direct mobile-to-service broadcasting in favor of an API-based proxy that handles the subscription lifecycle server-side [cite:source1, source2].
- **Requirement 2:** The Admin dashboard must implement a managed synchronization hook that centralizes connection logic, including retries and status monitoring [cite:source3].
- **Requirement 3:** The dashboard must remain in a 'pending sync' state until a valid user session is confirmed, then automatically initialize the real-time connection [cite:source4].
- **Requirement 4:** The connection manager must prevent unnecessary client recreation to minimize overhead and connection churn [cite:source5].
- **Requirement 5:** All real-time signals must be debounced on the client side to prevent UI flickering during rapid bursts of field activity.

---

## 4. Constraints & Guardrails

- **Managed Communication:** All broadcast signals must pass through the server-side API; no client-side direct-send logic should remain in the mobile application.
- **Connection Lifecycle:** Real-time subscriptions must be explicitly closed when the dashboard component unmounts to prevent memory leaks or ghost connections.
- **Performance:** Re-synchronization logic must not introduce more than a 200ms delay in the UI response time.
- **Scope Limitation:** This solution focuses on the *signaling* layer. It does not replace the existing data fetching logic; it only ensures the *trigger* for that fetching is reliably delivered.

---

## 5. Acceptance Criteria

- [ ] Mobile mutations successfully trigger the server-side broadcast gateway [cite:source2, source6].
- [ ] The dashboard successfully initializes the real-time channel only after a session is verified [cite:source4].
- [ ] The dashboard UI automatically reloads data upon receiving a broadcast signal.
- [ ] The system handles 'Error', 'Timed Out', and 'Closed' connection statuses by attempting a managed reconnect [cite:source3].
- [ ] The application no longer creates multiple redundant connection instances during a single session [cite:source5].

# Hardened Realtime Broadcast

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Field worker updates frequently fail to reach the Web Admin dashboard in real-time, forcing dispatchers to manually reload the page to see accurate task statuses [cite:source5]. This is caused by race conditions in the mobile app's signal dispatch and fragile connection management in the web browser [cite:source1, source2].
- **Business Goal:** Improve operational efficiency for dispatchers by providing a reliable, "zero-touch" live dashboard experience.
- **Hypothesis:** By enforcing a "wait-for-subscription" pattern and improving error resilience in the existing broadcast architecture, we can resolve synchronization issues without a costly architectural overhaul.
- **Success Metrics:**
    - 99.9% delivery success rate for 'refresh' signals sent from the mobile app.
    - Zero reported instances of "stale data" requiring a manual browser refresh after a worker update.
    - 50% reduction in WebSocket connection churn in the Web Admin [cite:source4].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-time Task Completion**
    - **User Intent:** A field worker completes a task and wants the dispatcher to see the update immediately.
    - **Desired Experience:** When the worker taps "Complete," the mobile app ensures the refresh signal is successfully received by the cloud infrastructure before concluding the background sync [cite:source1]. The dispatcher's screen updates within seconds without them touching the mouse.

- **Scenario: Recovering from Dashboard Sleep**
    - **User Intent:** A dispatcher returns to their desk after their laptop was in sleep mode.
    - **Desired Experience:** As soon as the network connection is restored, the dashboard identifies that the previous real-time channel is closed or errored [cite:source3]. It automatically re-establishes the subscription without requiring a full page reload, catching any updates missed during the disconnect.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The mobile application must verify that it has successfully joined the notification channel before attempting to broadcast a refresh signal [cite:source1].
- **Requirement 2:** The mobile application must maintain the connection long enough to receive a server acknowledgement of the broadcast before disposing of the connection resources [cite:source1].
- **Requirement 3:** The Web Admin must initialize its real-time listener as soon as valid credentials are available, independent of subsequent data reloads [cite:source2].
- **Requirement 4:** The system must detect and respond to channel errors (e.g., timeouts, unexpected closures) by implementing an exponential backoff retry strategy [cite:source3].
- **Requirement 5:** The Web Admin must utilize a persistent connection instance to prevent unnecessary reconnections when the UI re-renders [cite:source4].

---

## 4. Constraints & Guardrails
- **Architecture Stability:** This solution must iterate on the existing "Broadcast" pattern and must not introduce new persistent database tables (CDC) or polling mechanisms.
- **Mobile Resource Usage:** Connection hardening must not significantly increase battery consumption or data usage for field workers; connections should remain short-lived on mobile.
- **UI Neutrality:** Improving the sync logic should not alter the dashboard's visual design or existing layout.
- **Security:** Ensure that the "hardened" broadcast signals do not bypass existing authentication checks for the real-time service.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Mobile app successfully broadcasts signals even when the network has high latency, by waiting for subscription confirmation [cite:source1].
- [ ] Web Admin dashboard automatically reconnects to the refresh channel if the internet connection is toggled off and back on [cite:source3].
- [ ] Real-time subscription state is logged for troubleshooting (e.g., 'subscribed', 'error', 'closed') without failing silently [cite:source3].
- [ ] Rapid navigation within the Web Admin does not create multiple duplicate WebSocket connections [cite:source4].
- [ ] The dashboard successfully reloads data when a signal is received, even if the signal arrives while a previous data fetch is still in progress [cite:source2].

# Native Realtime DB Sync

## 1. Context & Objectives

- **Problem Statement:** Administrative actions (e.g., updating inventory, orders, or user roles) are currently throttled by a hardcoded 2.5-second delay [cite:source1]. This delay exists to ensure a manual broadcast signal propagates to the dashboard, but it makes the UI feel sluggish and unresponsive to the user [cite:source5].
- **Business Goal:** Improve operational efficiency for admins by removing artificial latency from all database mutation workflows [cite:source2].
- **Hypothesis:** Replacing the manual broadcast mechanism with native database-level subscriptions will eliminate the 2.5s API wait time while ensuring the dashboard remains reactive and accurate [cite:source3, source5].
- **Success Metrics:**
    - Average latency for mutation APIs (e.g., `updateInventoryInDb`) drops by >80%.
    - Zero instances of manual 'refresh' signals remaining in the server-side codebase.
    - Dashboard updates automatically reflect database changes within 500ms of transaction completion.

---

## 2. User Scenarios

- **Scenario: Rapid Inventory Management**
    - **User Intent:** An inventory manager needs to update stock levels for several items in quick succession.
    - **Desired Experience:** After clicking "Save," the UI should confirm the change instantly. The user should not see a loading spinner or experience a multi-second hang. The dashboard data for that item should update automatically as the transaction finishes in the background.

- **Scenario: Order Fulfillment Processing**
    - **User Intent:** A warehouse staff member marks an order as 'Processed' and expects the dashboard queue to update.
    - **Desired Experience:** The transition between 'Pending' and 'Processed' should be immediate for the user [cite:source2]. The native database listener should catch the status change and update the dashboard view without the backend having to send a specific 'refresh' command [cite:source3].

---

## 3. Functional Requirements

- **Requirement 1:** The system must utilize native database-level event streams (e.g., Supabase Realtime) instead of a custom broadcast channel [cite:source1, source3].
- **Requirement 2:** All administrative mutation functions (Orders, Items, Inventory, User Management) must return a response to the client immediately after the database transaction is committed [cite:source2, source5].
- **Requirement 3:** The dashboard must subscribe to specific tables and record-level changes to minimize unnecessary global data reloads [cite:source3].
- **Requirement 4:** The existing UI debounce logic must be preserved to prevent flickering during high-frequency updates (e.g., bulk route changes) [cite:source4].
- **Requirement 5:** The system must handle automatic resynchronization if the database stream connection is lost and subsequently restored.

---

## 4. Constraints & Guardrails

- **No Manual Signaling:** The use of manual broadcast signals or artificial `setTimeout` calls in the API response path is strictly prohibited.
- **Performance:** Database-level subscriptions must be configured to only listen to relevant tables to avoid performance overhead on the client [cite:source2].
- **Legacy Support:** The solution must cover all 8+ entry points currently using the legacy broadcast signal to ensure no part of the admin dashboard becomes "stale" [cite:source2].
- **Scalability:** The subscription model should support multiple concurrent admin users without hitting database connection limits.

---

## 5. Acceptance Criteria

- [ ] Mutation API calls (e.g., `updateOrderInDb`) complete in under 500ms in standard network conditions [cite:source5].
- [ ] The dashboard UI correctly reflects data changes made by other users or background processes without a page refresh.
- [ ] All code paths involving the previous 2.5s wait logic have been removed [cite:source1].
- [ ] Data consistency is maintained: if a database update fails, the dashboard does not show a false-positive update.
- [ ] The UI remains responsive and does not "lock up" or flicker during bulk data updates [cite:source4].

# Edge Function Signal Proxy

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Administrative actions (updates to orders, items, or inventory) are currently throttled by a hardcoded 2.5-second wait time required for real-time signal broadcasting [cite:source1]. This makes the system feel unresponsive and slow to users performing routine data management [cite:source5].
- **Business Goal:** Improve the perceived performance and efficiency of the admin dashboard by removing synchronous infrastructure delays from the critical path of user actions [cite:source2].
- **Hypothesis:** By moving the 2.5s signaling logic to a specialized proxy, we can return API responses instantly while ensuring the dashboard still refreshes in the background, leading to a significantly improved user experience.
- **Success Metrics:**
    - 100% reduction in the 2.5s blocking delay for write-heavy API routes [cite:source1].
    - Zero regression in dashboard data freshness (UI still reloads when changes occur) [cite:source4].
    - Successful utilization of existing Edge Function infrastructure for background tasks [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Bulk Inventory Update**
    - **User Intent:** An operations manager needs to update inventory counts for multiple items quickly.
    - **Desired Experience:** Upon clicking "Save," the manager receives an immediate confirmation that the changes were applied. They can move to the next task instantly while the dashboard in the background automatically refreshes its view a second later [cite:source4, source5].
- **Scenario: Team Member Management**
    - **User Intent:** An admin adds a new team user to the system.
    - **Desired Experience:** The admin sees the user added to the list immediately. The backend handles the necessary synchronization signals via the proxy without forcing the admin to wait for the signaling infrastructure to acknowledge the broadcast [cite:source2].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must trigger a refresh signal proxy immediately following any successful database mutation for core entities (Orders, Items, Users, Inventory) [cite:source2].
- **Requirement 2:** API routes must respond to the client as soon as the database update is confirmed and the proxy call is initiated, without waiting for the proxy's completion.
- **Requirement 3:** The proxy must handle the necessary subscription and broadcasting wait times (approx. 2.5s) in an isolated environment [cite:source1].
- **Requirement 4:** The existing dashboard refresh logic (including the 450ms debounce) must remain functional to prevent multiple rapid reloads [cite:source4].
- **Requirement 5:** The solution must utilize existing infrastructure to avoid introducing new third-party dependencies [cite:source3].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Reliability:** The proxy call must be robust; if the signaling proxy is temporarily unavailable, it should not cause the primary database mutation to fail.
- **Cost Efficiency:** Execution of the proxy must stay within the existing infrastructure's free or current tier limits [cite:source3].
- **Latency Budget:** The overhead of calling the proxy from the API must be negligible (target < 50ms).
- **Scope:** This solution specifically addresses the signaling delay and does not involve re-architecting how the dashboard listens for or handles data [cite:source4].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Write-heavy API responses return in < 300ms (previously ~2800ms) [cite:source1, source5].
- [ ] The dashboard UI reloads automatically after an update is performed in a separate session [cite:source4].
- [ ] Signaling logic is successfully offloaded to the Edge Function environment [cite:source3].
- [ ] Error handling ensures that a failure in the signaling proxy does not result in a 500 error for the user's primary action.
- [ ] No changes are required to the frontend subscription logic; it continues to receive 'refresh' events as before [cite:source1, source4].

# Async Background Signal

## 1. Context & Objectives

- **Problem Statement:** Administrative users experience a consistent 2.5-second lag whenever they update data (orders, inventory, team members) because the system waits for a UI synchronization signal to confirm delivery before completing the request [cite:source1, source5].
- **Business Goal:** Improve the perceived performance and responsiveness of the Web Admin system to support high-velocity operations like bulk routing and inventory management [cite:source2].
- **Hypothesis:** By executing the UI refresh signal as a background task, we can reduce API latency by over 90% without compromising the real-time accuracy of the dashboard [cite:source3].
- **Success Metrics:**
    - **Latency Reduction:** Mutation API response times drop from ~2600ms to <250ms.
    - **Refresh Reliability:** 100% of dashboard instances continue to reload automatically following a background update.
    - **User Satisfaction:** Elimination of the perceived "hang" state during routine administrative tasks.

---

## 2. User Scenarios

- **Scenario: Real-Time Inventory Adjustment**
    - **User Intent:** An admin updates the stock level for a high-demand item and needs to move to the next item immediately.
    - **Desired Experience:** The user clicks "Save," and the success confirmation appears almost instantly. In the background, the system ensures that any other open dashboard sessions see the updated stock level within a few seconds without making the active admin wait [cite:source4].

- **Scenario: Bulk Order Management**
    - **User Intent:** An operator routes a large batch of orders to a new fulfillment center.
    - **Desired Experience:** Each update operation completes in milliseconds. The system handles the necessary "refresh" signals in the background, preventing the UI from locking up or showing a loading spinner for every single order in the batch [cite:source2].

---

## 3. Functional Requirements

- **Requirement 1:** The system must decouple the database mutation logic from the UI broadcast logic.
- **Requirement 2:** Data mutation APIs must return a response to the user as soon as the database transaction is finalized.
- **Requirement 3:** The UI refresh signal must be dispatched as a non-blocking background task that does not hold the primary request-response cycle open [cite:source3].
- **Requirement 4:** The 2.5-second mandatory wait period for signal subscription confirmation must be removed from the critical path [cite:source1].
- **Requirement 5:** The solution must preserve the existing "refresh" event structure to ensure compatibility with current dashboard listeners [cite:source4].

---

## 4. Constraints & Guardrails

- **Infrastructure Stability:** The solution must utilize existing platform capabilities (e.g., background execution threads) rather than introducing external message queues or new dependencies [cite:source3].
- **Consistency Model:** The system will move to an "eventually consistent" UI model where the dashboard might refresh a few hundred milliseconds after the API call finishes, which is acceptable given existing frontend debouncing [cite:source4].
- **Error Handling:** Failures in the background broadcast task must be logged silently and must not cause the primary user action (the DB write) to fail or roll back.
- **Scope:** This solution specifically addresses the latency in the broadcast signal; it does not replace the broadcast mechanism with native database replication [cite:sibling_native_realtime_sync].

---

## 5. Acceptance Criteria

- [ ] Administrative write operations (Item update, Order update, etc.) consistently respond in under 300ms in production-like environments.
- [ ] The dashboard successfully triggers a data reload when a mutation occurs on a different session.
- [ ] Background tasks are verified to execute to completion even after the HTTP response has been sent to the client.
- [ ] No regression in data integrity; database writes must remain the primary priority and succeed independently of the broadcast signal.
- [ ] The hardcoded 2500ms timeout is eliminated from the system's execution path [cite:source1].

# Unified Production Notes System

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Current synchronization logic explicitly overwrites internal manufacturing instructions with incoming Shopify data [cite:source1], while UI fallback mechanisms risk leaking internal notes into customer-facing fields [cite:source2].
- **Business Goal:** Protect proprietary manufacturing IP and workflow integrity by ensuring internal notes are never lost or exposed during external data syncs.
- **Hypothesis:** By decoupling the storage layers [cite:source3] and implementing a reconciliation middleware, we will provide a stable source of truth for both factory workers and managers [cite:source5].
- **Success Metrics:**
    - 0% data loss rate for internal manufacturing notes during Shopify sync cycles.
    - 100% removal of internal data from customer-facing fields in the mobile application.
    - Positive usability score from factory managers regarding the clarity of internal vs. external note separation.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Preserving High-Priority Manufacturing Logic**
    - **User Intent:** A factory manager needs to add a specific "Manager Note" about a material substitution that should not be visible to the customer.
    - **Desired Experience:** The manager enters the note in the dashboard. Later, when the customer updates their shipping address on Shopify, the sync engine triggers. The manager's substitution note remains intact and isolated, rather than being overwritten by the generic Shopify order update [cite:source1].
- **Scenario: Conflict-Free Worker Fulfillment**
    - **User Intent:** A worker needs to see clear instructions for a specific item without confusion from old customer requests.
    - **Desired Experience:** The worker opens the Order Detail Screen. They see two clearly labeled sections: "Customer Request" and "Factory Instructions." Because the system no longer uses risky fallback logic [cite:source2], the worker is never confused by seeing a customer's old shipping note in the "Manager Note" slot [cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must utilize dedicated, isolated storage for internal manufacturing notes that is physically distinct from Shopify-provided JSON data [cite:source3].
- **Requirement 2:** A sync reconciliation layer must be established to prioritize local administrative changes over incoming remote data for specific internal fields.
- **Requirement 3:** The UI must implement a dual-view system that explicitly categorizes notes as "Internal" (Manager/Worker) or "External" (Customer) without utilizing fallbacks between the two [cite:source2].
- **Requirement 4:** All existing partial implementations of the decoupled note system (currently existing only in UI types) must be unified under this new storage architecture [cite:source4].
- **Requirement 5:** The system must support the migration of existing "Manager Notes" currently trapped in temporary JSON storage to the new isolated storage structure.

---

## 4. Constraints & Guardrails
- **Offline Resilience:** The sync middleware must handle note reconciliation even if the device has been offline during multiple Shopify updates.
- **Performance:** Database migrations and the new reconciliation layer must not increase order sync latency by more than 10%.
- **UI Consistency:** The separation of notes must be enforced across all mobile screens, including the Worker Dashboard and Item Detail views [cite:source5].
- **Zero-Leakage Policy:** Internal manufacturing notes must never be included in any automated customer-facing exports or emails.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The database schema is updated to include dedicated columns for internal notes [cite:source3].
- [ ] A Shopify sync operation successfully updates order details without modifying the newly isolated internal note fields [cite:source1].
- [ ] The "Manager Note" field in the UI displays as empty if no internal note exists, rather than falling back to order notes [cite:source2].
- [ ] All worker-facing screens correctly distinguish between customer instructions and manager instructions [cite:source5].
- [ ] Existing data in the "raw" JSON column is successfully migrated to the new dedicated storage for all active orders.

# Decoupled Storage for Internal Manufacturing Notes

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Internal manufacturing instructions are frequently lost or corrupted because they share the same JSON-based storage fields as customer-facing notes, which are overwritten during Shopify synchronizations [cite:source1][cite:source2]. Additionally, UI logic incorrectly falls back to customer notes when internal notes are missing, leading to data confusion [cite:source3].
- **Business Goal:** Ensure absolute data integrity for manufacturing workflows by physically separating internal administrative notes from external platform data.
- **Hypothesis:** Completing the work initiated in PR #14—specifically adding a dedicated database column and removing sync-level dependencies—will permanently stop internal data loss [cite:source5].
- **Success Metrics:**
    - Zero instances of internal note overwrites during Shopify syncs.
    - 100% removal of UI fallback logic that mixes internal and external note fields.
    - Successful migration of existing legacy notes to the new isolated storage structure.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution.*

- **Scenario: Production Manager adding sensitive workflow notes**
    - **User Intent:** A manager wants to add a specific instruction regarding a fabric defect that the customer should not see.
    - **Desired Experience:** The manager enters the note in the "Manager Note" field. They can trust that this note is saved in a secure, internal-only location [cite:source4]. Even if the order is refreshed from Shopify later that day to update a shipping address, the manager's note remains intact and is never merged with the customer's order notes [cite:source2].

- **Scenario: Workshop Worker viewing task instructions**
    - **User Intent:** A worker needs to see the specific manufacturing instructions for an item on their dashboard.
    - **Desired Experience:** The worker opens the order and sees a clearly labeled "Worker Note." Because the system no longer uses fallbacks, if the field is empty, the worker knows there are no internal instructions, rather than being shown a customer's generic order note which might be irrelevant to their specific task [cite:source6].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do.*

- **Requirement 1:** The database schema must include a dedicated column for internal administrative notes, independent of the raw JSON blob [cite:source4].
- **Requirement 2:** The synchronization engine must be updated to exclude the new internal notes column from any merge or overwrite operations initiated by external platforms like Shopify [cite:source2].
- **Requirement 3:** Update the internal update logic to stop the automated synchronization between the internal note field and customer-facing instructions [cite:source1].
- **Requirement 4:** The mobile application UI must strictly display data from the dedicated internal notes field without falling back to secondary fields like `orderNotes` or `sharedInstructions` [cite:source3][cite:source6].
- **Requirement 5:** Provide a one-time migration utility to move existing internal notes stored in the JSON blob into the new dedicated column.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Privacy:** Internal notes must never be synchronized back to Shopify or any other customer-facing platform.
- **UI Consistency:** The distinction between "Manager Notes" (internal) and "Customer Notes" (external) must be visually distinct in all dashboard views [cite:source6].
- **Performance:** Database migrations must be performant and not lock the orders table for extended periods during high-traffic sync windows.
- **Backward Compatibility:** During the transition, the UI must handle orders that have not yet been migrated without crashing.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete.*

- [ ] A dedicated `admin_notes` column is present in the database schema [cite:source4].
- [ ] Shopify sync tests confirm that updating an order via the API does not change the value of the `admin_notes` column [cite:source2].
- [ ] The "Worker Note" and "Manager Note" fields in the mobile app only show data from the internal storage, with no fallbacks to customer data [cite:source3].
- [ ] Updating an internal note no longer triggers an automatic update to the `sharedInstructions` or `itemNotes` within the JSON column [cite:source1].
- [ ] A successful migration of existing data has been verified in the staging environment.

# Defensive JSON Guardrail

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Internal manufacturing notes (admin notes) are frequently overwritten during Shopify synchronization or general item updates because the system logic treats all note fields as a single synchronized unit within the JSON storage [cite:source1, source2]. Additionally, the UI mistakenly displays customer-facing notes in internal fields if the internal field is empty, creating confusion and data leakage [cite:source3, source5].
- **Business Goal:** Protect the integrity of internal production workflows by ensuring that manufacturing-specific instructions are never lost or conflated with customer-facing data.
- **Hypothesis:** By hardening the application logic that governs how the existing JSON column is updated and viewed, we can isolate internal notes from external updates without the complexity of a database migration [cite:source4].
- **Success Metrics:**
    - Zero reported cases of internal note data loss following a Shopify sync.
    - 100% elimination of "Customer Notes" appearing in the "Worker/Manager Note" UI slots.
    - Successful deployment of note protection logic without altering the existing database schema.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Protecting Local Instructions during Sync**
    - **User Intent:** A Production Manager adds a specific instruction for a seamstress to an order item. Later, the order is updated in Shopify (e.g., shipping address change).
    - **Desired Experience:** When the system syncs with Shopify, the manager’s instruction remains intact. The system recognizes the internal note as "protected local state" and does not overwrite it with the incoming customer data from Shopify [cite:source2].

- **Scenario: Accurate Production Viewing**
    - **User Intent:** A Worker views a task on the dashboard to see what special actions are required.
    - **Desired Experience:** The worker sees a clear "Worker Note" if one exists. If no internal note was provided, the field remains empty or shows a clear "No internal notes" state, rather than confusingly displaying the customer's general order note as a fallback [cite:source3, source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must prevent general item note updates from automatically propagating to internal-only administrative fields [cite:source1].
- **Requirement 2:** During external platform synchronization (e.g., Shopify), the system must prioritize the preservation of existing internal note fields over incoming remote data [cite:source2].
- **Requirement 3:** The interface must strictly map internal display fields (e.g., "Manager Note") to internal data sources, removing all fallbacks to customer-facing order notes [cite:source3, source5].
- **Requirement 4:** The system must support the ability to clear or edit internal notes without affecting the customer-facing note fields [cite:source1].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **No Schema Changes:** The solution must function entirely within the existing database structure; no new columns may be added to the orders or items tables [cite:source4].
- **Data Integrity:** Any defensive logic must ensure that if an internal note is updated, it does not inadvertently corrupt the surrounding JSON structure in the database.
- **UI Consistency:** The "Worker/Manager Note" labels must be used consistently across the dashboard, order details, and item details screens, following the same strict data source rules [cite:source5].
- **Scope Limitation:** This solution does not address the lack of physical data isolation in the database; it only addresses the logic-level behavior of the existing shared storage.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Updating a general item note in the admin panel does not change the content of the 'adminNote' field in the JSON record.
- [ ] A Shopify sync event that modifies an order does not empty or overwrite pre-existing 'adminNote' or 'sharedInstructions' fields.
- [ ] The mobile application's 'Worker Note' display shows empty when no internal note is present, even if a customer 'Order Note' exists.
- [ ] The 'Manager Note' display in the order details screen correctly shows internal-only data without falling back to customer-facing fields.
- [ ] All defensive merging logic passes unit tests simulating conflict scenarios between local internal notes and incoming external updates.

# Systemic Uppercase Canonicalization

## 1. Context & Objectives

- **Problem Statement:** The system fails to resolve order items because the database stores identifiers in lowercase or mixed-case while the synchronization engine and barcode scanners strictly utilize uppercase formats [cite:source1, source2]. This case-sensitivity in the database leads to failed lookups even when the ID is technically correct [cite:source3].
- **Business Goal:** Establish a reliable, immutable standard for data identifiers that ensures seamless interoperability between physical barcodes, the database, and the mobile application.
- **Hypothesis:** Standardizing all identifiers to uppercase at the storage level will eliminate lookup failures and simplify the codebase by removing the need for defensive runtime case-conversion [cite:source4].
- **Success Metrics:**
    - 100% match rate for valid barcode scans.
    - Zero instances of duplicate IDs differing only by case in the database.
    - Significant reduction in maintenance overhead by deprecating redundant normalization helpers [cite:source5].

---

## 2. User Scenarios

- **Scenario: High-Volume Warehouse Scanning**
    - **User Intent:** A warehouse operator needs to scan hundreds of items quickly to confirm order fulfillment.
    - **Desired Experience:** Every scan results in an immediate match. Because the barcode (uppercase) matches the database (now uppercase), there is no delay or 'Item Not Found' error caused by the system's internal casing logic [cite:source2].

- **Scenario: Order Data Ingestion**
    - **User Intent:** An administrator imports new orders from an external platform (e.g., Shopify).
    - **Desired Experience:** Regardless of how the ID is formatted in the source file, the system automatically cleans the data—stripping prefixes and converting to uppercase—before it is saved [cite:source6]. This ensures the data is ready for the mobile sync engine immediately upon creation.

- **Scenario: Cross-Platform Data Consistency**
    - **User Intent:** A manager views an order on the web dashboard while a picker views it on a mobile device.
    - **Desired Experience:** Both users see the exact same identifier format. There is no confusion caused by the web app showing lowercase IDs while the mobile app expects uppercase, ensuring a single source of truth across the organization [cite:source5].

---

## 3. Functional Requirements

- **Requirement 1: Database Migration:** All existing `order_id` and item identifier fields in the production database must be migrated to a canonical uppercase format [cite:source3].
- **Requirement 2: Centralized Identity Bridge:** Implement a single, unified utility for ID normalization that performs trimming, prefix stripping, and uppercase transformation [cite:source6]. All application modules must use this bridge for any ID-related operations [cite:source5].
- **Requirement 3: Write-Time Validation:** The system must enforce uppercase canonicalization at the point of data entry (API and ingestion layers) to prevent non-conforming data from entering the storage layer.
- **Requirement 4: Query Standardization:** All database queries must be updated to expect uppercase identifiers, allowing for simple exact-match logic rather than expensive case-insensitive searches [cite:source3].
- **Requirement 5: UI Store Alignment:** Update local state management to store and compare identifiers in the canonical uppercase format, removing conflicting lowercase comparison logic [cite:source4].

---

## 4. Constraints & Guardrails

- **Non-Destructive Migration:** The data migration process must include a backup phase to ensure no IDs are lost or incorrectly altered during the transition to uppercase.
- **External ID Preservation:** While internal IDs are canonicalized, any links to external source URLs (e.g., Shopify admin links) must remain intact and functional.
- **No Runtime Overhead:** The solution must prioritize storage-level normalization to avoid the performance costs of performing case-conversion during every search or filter operation.
- **Scope Exclusion:** This initiative does not cover the normalization of non-identifier text fields (e.g., customer names or item descriptions).

---

## 5. Acceptance Criteria

- [ ] All existing records in the `order_items` and related tables have been successfully converted to uppercase.
- [ ] New orders created via the ingestion engine are automatically stored in uppercase regardless of input format.
- [ ] Barcode scans on mobile devices resolve correctly without requiring manual case-transformation at the query site [cite:source2].
- [ ] Redundant normalization utilities in the web-admin and mobile app have been removed and replaced by the centralized bridge [cite:source5].
- [ ] The system no longer uses `.toLowerCase()` for identifier comparisons in the front-end state management [cite:source4].

# Centralized ID Normalization Utility (IdentityBridge)

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The system currently fails to resolve order items because the sync engine forces IDs to uppercase [cite:source1] while the database requires exact case-sensitive matches [cite:source2, source3]. This mismatch is exacerbated by fragmented utility logic across different platforms [cite:source4].
- **Business Goal:** Ensure warehouse operations are never interrupted by ID resolution failures during scanning or syncing.
- **Hypothesis:** By centralizing ID transformation into a single "IdentityBridge," we can ensure that the application always presents the correct casing to the database, regardless of how the ID was scanned or stored [cite:source4, source8].
- **Success Metrics:**
    - 100% match rate for valid IDs between the mobile scanner and the backend database.
    - Elimination of duplicate ID normalization helpers across the codebase.
    - Zero reports of "Order Not Found" errors caused by casing mismatches.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Mobile Scanning Workflow**
    - **User Intent:** A warehouse operator scans a physical barcode to process an order.
    - **Desired Experience:** Even though the barcode contains uppercase characters and Shopify prefixes [cite:source7], the app correctly identifies the order in the database (which stores IDs in lowercase) without the user having to manually re-type or correct the scan. The transition from physical scan to digital record is seamless.

- **Scenario: Web Admin Order Lookups**
    - **User Intent:** An administrator searches for a specific order ID in the web portal to check sync status.
    - **Desired Experience:** The search utility automatically applies the same normalization rules as the mobile app [cite:source4]. Whether the admin pastes a raw ID from Shopify or a standardized ID from a report, the system resolves it correctly by bridging the input to the database-native format.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must provide a single, shared utility for all ID transformations used by both the mobile and web platforms [cite:source4].
- **Requirement 2:** The normalization logic must handle the stripping of specific platform prefixes (e.g., Shopify prefixes) and whitespace trimming [cite:source6].
- **Requirement 3:** The utility must provide a specific "Database-Ready" transformation that converts IDs to the casing required by the storage layer [cite:source2].
- **Requirement 4:** The utility must provide a "Display-Ready" transformation that maintains the uppercase format required for barcode consistency [cite:source7].
- **Requirement 5:** All database query sites must be updated to pass IDs through this centralized bridge before executing a search [cite:source3].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **No Data Migration:** This solution must not require altering existing records in the database; it must solve the problem at the application logic layer.
- **Barcode Integrity:** The uppercase standard for physical barcodes and barcode generation must be preserved to maintain compatibility with existing hardware [cite:source7].
- **Cross-Platform Parity:** Logic must be identical across Web and Mobile environments to prevent synchronization drift [cite:source4].
- **Performance:** Normalization must occur in memory and should not introduce measurable latency to the scanning or search workflows.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A single, unified identity utility is created and used across all application modules.
- [ ] Unit tests confirm that input variants (lowercase, uppercase, prefixed) all resolve to the same database-compliant string.
- [ ] All legacy, fragmented normalization helpers in the web-admin and mobile app are removed [cite:source4].
- [ ] Mobile scanning successfully resolves items when the database contains lowercase IDs and the scanner provides uppercase IDs [cite:source1, source2].
- [ ] Error handling is implemented for cases where an ID cannot be normalized (e.g., invalid characters).

# Query-Time Case Normalization

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The application's sync engine fails to retrieve order items because it queries the database using uppercase IDs generated by internal logic, whereas the underlying database stores these IDs in lowercase [cite:source1, source2]. This case-sensitivity mismatch results in "not found" errors for valid orders [cite:source3].
- **Business Goal:** Restore the reliability of the order synchronization process by ensuring that query parameters always match the database's expected format.
- **Hypothesis:** By implementing a query-time normalization shim that converts search tokens to lowercase just before they hit the database, we can fix order resolution without the risk of migrating existing data or breaking the barcode ecosystem [cite:source4].
- **Success Metrics:**
    - Zero failed order lookups caused by case-sensitivity mismatches in production logs.
    - 100% parity between scanned barcode IDs (uppercase) and database record resolution.
    - No regression in barcode scanning speed or performance.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Scanning a Physical Order Barcode**
    - **User Intent:** A warehouse operator scans a physical barcode label (which uses uppercase formatting) to pull up order details.
    - **Desired Experience:** The app reads the uppercase ID from the barcode, transparently converts the query parameter to match the database's lowercase storage, and immediately displays the correct order information without requiring a manual retry [cite:source4, source5].
- **Scenario: Background Order Synchronization**
    - **User Intent:** The system automatically refreshes the active database to ensure order item statuses are up to date.
    - **Desired Experience:** The sync engine processes its internal list of canonical uppercase IDs and successfully retrieves the corresponding records from the backend, ensuring the local store remains accurate and synchronized [cite:source1].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must automatically normalize all order-related query parameters to lowercase immediately prior to database execution.
- **Requirement 2:** The normalization must be restricted to the database query layer to preserve the uppercase format required for physical barcode generation and internal canonical logic [cite:source4].
- **Requirement 3:** The solution must handle both manual search inputs and automated sync engine queries.
- **Requirement 4:** The query logic must continue to use high-performance exact-match filters rather than switching to computationally expensive case-insensitive pattern matching [cite:source3].

---

## 4. Constraints & Guardrails
- **Data Integrity:** This solution must not modify or migrate any existing data within the production database.
- **Scope Limitation:** This is a targeted patch for query-site logic; it does not include a global refactor of ID utilities across the entire codebase (see sibling options for broader architectural changes).
- **Performance:** The lowercase transformation must introduce negligible latency (under 5ms) to the query lifecycle.
- **Transparency:** The transformation should be invisible to the end user; the UI should still reflect the scanned format or the user's input format.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Scanned barcodes containing uppercase alphanumeric characters successfully return matching records from the database.
- [ ] Manual ID entry is case-agnostic (users can type in any case and still find the record).
- [ ] The automated sync engine can refresh records for IDs that are stored in lowercase in the database but managed as uppercase in the app [cite:source1, source2].
- [ ] Error logs no longer show zero-result queries for IDs that are known to exist in a different case [cite:source3].
- [ ] Physical barcode generation remains in uppercase to ensure compatibility with existing hardware [cite:source4].

# Shared Domain & Reliable Local-First Persistence

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current manufacturing workflow relies on a volatile in-memory mock system that defaults to local-only mode, leading to "successful" UI feedback for actions that are never actually persisted to the database [cite:source1, source5]. Furthermore, critical business logic like workflow transitions is duplicated across the stack, creating maintenance debt and potential logic drift [cite:source3].
- **Business Goal:** Ensure 100% data integrity for floor manufacturing operations while maintaining the high-speed responsiveness of the existing mock-based UI [cite:source2].
- **Hypothesis:** Implementing a shared domain library and a durable local-first persistence engine will eliminate data loss incidents and reduce the effort required to update manufacturing workflows by 50%.
- **Success Metrics:**
    - **Zero Data Loss:** 100% of manufacturing actions performed offline or in "local mode" eventually synchronize with the Supabase dashboard [cite:source5].
    - **Logic Parity:** 0 instances of workflow rules (e.g., allowed transitions) being defined in multiple locations [cite:source3].
    - **Sync Latency:** Background synchronization completes within 5 seconds of the device re-establishing a network connection.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The Offline Manufacturer**
    - **User Intent:** A manufacturing lead needs to record item completions in a warehouse zone with intermittent Wi-Fi.
    - **Desired Experience:** The lead performs scans and state changes. The app responds instantly [cite:source2], providing immediate feedback that the work is "recorded locally." Even if the app is closed or the battery dies, the data remains safe. Once they return to a Wi-Fi zone, the system silently pushes the updates to the central dashboard without requiring manual intervention [cite:source5].

- **Scenario: The Workflow Update**
    - **User Intent:** An operations manager needs to add a new "Quality Inspection" step to the manufacturing workflow.
    - **Desired Experience:** The manager updates the workflow definition in a single shared configuration. Immediately, both the web-admin dashboard and the mobile manufacturing app enforce this new rule [cite:source3]. There is no period where the mobile app allows transitions that the server rejects, as they share the same underlying logic engine.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must utilize a shared domain library for all manufacturing business logic, including state transitions and item validation rules [cite:source3].
- **Requirement 2:** Data changes must be written to a durable local storage engine immediately upon user action, replacing the current volatile in-memory database [cite:source2].
- **Requirement 3:** The application must maintain a "sync queue" that automatically attempts to reconcile local changes with the remote server whenever a network connection is detected [cite:source5].
- **Requirement 4:** The user interface must provide a clear status indicator showing if the device is currently "Synced" or has "Pending Changes."
- **Requirement 5:** The system must automatically resolve conflicts using a "last-write-wins" strategy unless a significant data discrepancy is detected.
- **Requirement 6:** The default application state should prioritize persistent storage over temporary mock states, regardless of environment variable configurations [cite:source4].

---

## 4. Constraints & Guardrails
- **Performance:** Local write operations must be completed in under 100ms to maintain the "instant" feel of the current mock system [cite:source2].
- **Platform Agnostic:** The shared domain library must be compatible with both mobile and web environments without platform-specific modifications.
- **Data Privacy:** Local storage must be encrypted or restricted to the application's private sandbox to prevent unauthorized data access.
- **Out of Scope:** This initiative does not include a full migration to a specific third-party offline-first database (e.g., Realm or WatermelonDB), focusing instead on a custom sync layer for the existing architecture.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] All `ALLOWED_TRANSITIONS` and manufacturing workflow rules are imported from a single shared package [cite:source3].
- [ ] Manufacturing actions performed while the device is in Airplane Mode survive a full application force-close and restart [cite:source5].
- [ ] The dashboard reflects updates made on mobile within 10 seconds of the mobile device regaining network access.
- [ ] The application no longer defaults to a "local-only" mode that discards data on refresh or session end [cite:source1, source4].
- [ ] UI indicators correctly transition from "Unsynced" to "Synced" status during a background reconciliation.
- [ ] Error handling is implemented for failed sync attempts, with a retry mechanism that does not block the user from continuing work.

# Unified API Architecture

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current architecture uses a client-side mock adapter that intercepts network requests, leading to scenarios where manufacturing updates are saved to local memory but never reach the database [cite:source1, source5]. This results in data inconsistency and "silent" failures where work performed on-device is lost [cite:source2].
- **Business Goal:** Ensure 100% data integrity for manufacturing operations by standardizing on a single server-side source of truth.
- **Hypothesis:** By retiring the client-side mock system and unifying business logic on the server, we will eliminate logic duplication and prevent accidental data loss caused by environment misconfiguration [cite:source3, source5].
- **Success Metrics:**
    - 0% discrepancy between manufacturing actions performed in the app and records in the central database.
    - 100% removal of manufacturing state transition logic from the client-side mock files [cite:source3].
    - Reduction in developer support tickets related to "missing data" in development environments.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Production Manufacturing Update**
    - **User Intent:** An operator updates the status of a production item in the factory.
    - **Desired Experience:** The app transmits the update immediately to the server. The server validates the transition against central business rules and commits it to the database [cite:source4]. The operator receives a confirmation only after the server confirms persistence, ensuring no data is lost if the environment was misconfigured.
- **Scenario: Development & Testing**
    - **User Intent:** A developer tests a new workflow transition without polluting production data.
    - **Desired Experience:** The app connects to a development server. The server, rather than the app's local memory, provides mock data and handles the logic [cite:source4]. The developer experiences the exact same network flow as production, ensuring that "it works on my machine" translates accurately to the live environment.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must route all manufacturing mutations through the standardized HTTP API, regardless of whether the environment is development or production [cite:source4, source5].
- **Requirement 2:** The application must remove all client-side interception of API calls (mock adapters) to ensure the network layer is never bypassed [cite:source1].
- **Requirement 3:** All business rules, such as allowed workflow state transitions, must be executed exclusively on the server [cite:source3].
- **Requirement 4:** The server must support a "mock mode" toggle that allows it to use non-persistent or sandboxed data while still exercising the real API logic.
- **Requirement 5:** The client must display a clear error if the network is unavailable, rather than falling back to a silent local-only state [cite:source2].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **No Local Persistence:** This solution explicitly excludes local-first background syncing; all actions require an active server connection to be considered successful.
- **Latency Performance:** Server-side mock responses must return within 200ms to maintain the responsive feel of the previous local mock system.
- **Logic Migration:** Existing validation logic must be fully migrated to the server before the client-side mock code is removed to avoid feature regression [cite:source3].
- **API Compatibility:** The server-side API must support all existing manufacturing workflows currently simulated in the mock system [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The client-side mock adapter is fully removed from the application initialization flow [cite:source1].
- [ ] All manufacturing state transitions are validated by the server-side API [cite:source3, source4].
- [ ] Data updated in the mobile app is immediately visible in the administrative dashboard in all environment modes [cite:source5].
- [ ] The application fails gracefully with a network error message if the server is unreachable, instead of continuing in a local-only state.
- [ ] Business logic code for manufacturing workflows is no longer duplicated in client-side testing files [cite:source3].

# Hardened Environment Safety

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The system currently defaults to a local mock mode that does not persist data to the database, leading to scenarios where manufacturing actions appear successful but are silently lost [cite:source4].
- **Business Goal:** Ensure data integrity by making remote persistence the primary and default operating state for all environments.
- **Hypothesis:** By flipping the default connectivity logic and adding prominent UI indicators, we will eliminate accidental usage of the mock adapter and the resulting data inconsistencies [cite:source1].
- **Success Metrics:**
    - 100% of manufacturing actions in standard development/staging setups reach the Supabase database by default.
    - 0 instances of developers or testers mistaking mock data for persisted production data.
    - Positive feedback from the engineering team on the clarity of the environment state.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Default Developer Onboarding**
    - **User Intent:** A new developer clones the repository and starts the application to test a manufacturing workflow.
    - **Desired Experience:** The application immediately attempts to connect to the remote API. If no credentials or URL are provided, the app prompts for configuration rather than silently enabling mock mode and discarding the developer's test data [cite:source1, source3].

- **Scenario: Intentional Mock Testing**
    - **User Intent:** A tester needs to verify a UI transition using a specific seed data set without affecting the live database.
    - **Desired Experience:** The tester explicitly enables "Mock Mode" via a configuration flag. Upon login, a prominent yellow banner or status badge appears at the top of the interface stating "MOCK MODE: Data will not be saved." This provides continuous context that their actions are non-persistent [cite:source2].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The application must default to Remote API connectivity if no environment flags are explicitly set to 'mock' [cite:source4].
- **Requirement 2:** The system must show a persistent, non-dismissible UI indicator (e.g., a header banner) whenever the mock adapter is active [cite:source2].
- **Requirement 3:** All manufacturing confirmation screens must display a "Non-Persistent" warning if mock mode is detected to prevent users from believing an action is final [cite:source3].
- **Requirement 4:** The application must provide a clear error state or "Configuration Required" screen if the remote API is unreachable and mock mode has not been explicitly requested, instead of falling back to local memory [cite:source1].

---

## 4. Constraints & Guardrails
- **Preserve Mock Utility:** The existing mock infrastructure and seed data must remain available for automated testing and isolated UI development; it simply must not be the default state.
- **No Backend Changes:** This solution is restricted to the client-side configuration and UI layer; it does not involve refactoring the shared logic between mock and real services (covered by alternative architecture proposals).
- **Zero Performance Impact:** The environment check and UI banner must not introduce any measurable latency to the application startup or interaction cycles.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The application fails to boot or shows a clear "Network Error" when the API URL is missing, rather than defaulting to local mocks.
- [ ] A "MOCK MODE" banner is clearly visible on every screen when the mock adapter is initialized.
- [ ] The manufacturing workflow successfully persists data to the remote database in the default configuration without manual flag setting.
- [ ] Explicitly setting the environment to 'mock' still enables the local memory database and seed data for valid testing scenarios.
- [ ] There is no "silent" transition between remote and mock modes during a single session if connectivity is lost.

# Global Versioned Cache Manager

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users frequently see outdated information on the dashboard after making changes on individual order pages because the application lacks a unified strategy for data invalidation [cite:source1, source5].
- **Business Goal:** Minimize operational errors and user confusion by ensuring that order statuses and financial totals are consistent across all views in the admin application.
- **Hypothesis:** By implementing a formal global versioning framework in shared browser storage, we can trigger precise, immediate data refreshes across all pages and tabs without relying on fragile network broadcasts or long-interval polling [cite:source4, source5].
- **Success Metrics:**
    - Zero reports of "stale data" on the dashboard following order updates.
    - Reduction of the dashboard's background polling interval from 60 seconds to a purely fail-safe 5-minute interval [cite:source5].
    - Data synchronization latency across browser tabs reduced to <500ms.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Immediate Dashboard Update after Action**
    - **User Intent:** An admin updates an order status from "Pending" to "Shipped" on the detail page and expects the dashboard to reflect this change immediately upon return.
    - **Desired Experience:** When the user navigates back to the dashboard, the system detects that the global "state version" has increased. The dashboard automatically refreshes its cache in the background, showing the "Shipped" status without the user needing to manually refresh or wait for the 60-second poll [cite:source2].

- **Scenario: Cross-Tab Consistency**
    - **User Intent:** An admin has the main dashboard open in one tab and multiple order details open in other tabs for high-volume processing.
    - **Desired Experience:** As the admin saves changes in an order detail tab, the main dashboard tab receives a storage-level signal. It invalidates only the relevant portions of its cache, ensuring that the aggregate totals and order lists are updated in real-time across all open tabs [cite:source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must maintain a monotonically increasing "Global State Version" in shared browser storage [cite:source4].
- **Requirement 2:** Every write operation on an order or item must increment this global version and update the local data version simultaneously.
- **Requirement 3:** Pages must perform a "version check" during lifecycle events (mount, window focus) to compare the current page data version against the global version [cite:source2].
- **Requirement 4:** The framework must utilize browser storage events to notify all active tabs when the global version has changed.
- **Requirement 5:** The solution must unify the storage strategy, moving away from the current conflict where some pages use persistent storage while others use ephemeral storage [cite:source1].
- **Requirement 6:** The dashboard's pre-population of detail pages must include the current version tag to ensure the detail page knows exactly how fresh its initial data is [cite:source3].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Storage Limits:** Versioning metadata must be lightweight to avoid exceeding the 5MB localStorage limit [cite:source4].
- **Performance:** Version checks must be non-blocking and occur without causing visible layout shifts unless data has actually changed.
- **Conflict Resolution:** If multiple updates occur simultaneously, the system must ensure the version number increments correctly (last-write-wins is acceptable for the version number).
- **Scope Exclusion:** This framework is for client-side synchronization and does not replace server-side validation or database integrity checks.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The global version increments immediately upon any PATCH or POST update to order data.
- [ ] Navigating from an Order Detail page back to the Dashboard results in an immediate revalidation of data if the version has changed [cite:source1].
- [ ] Opening the app in a second tab reflects the same data version as the first tab.
- [ ] The 60-second fallback polling is no longer the primary driver for data freshness [cite:source5].
- [ ] Cache invalidation triggers successfully even if the browser's real-time socket connection is temporarily interrupted.
- [ ] No PII or sensitive order details are stored in the versioning metadata; it remains a simple numeric or timestamp-based counter.

# Cross-Page Storage Synchronization

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The admin dashboard remains stale after order updates because it uses persistent storage (localStorage) while order detail pages use ephemeral storage (sessionStorage) [cite:source1]. This discrepancy, combined with a reliance on network-based signals that can be missed or delayed, forces users to wait up to 60 seconds for a fallback refresh [cite:source4].
- **Business Goal:** Improve operational efficiency and data trust by ensuring the admin team always sees the most current order status across the entire application interface.
- **Hypothesis:** By unifying the caching mechanism into a single storage type and using native browser storage events to broadcast updates, we can eliminate the stale data gap without the overhead of a full global state management library [cite:source2].
- **Success Metrics:**
    - **Zero-Latency Updates:** Dashboard reflects order changes within 500ms of a modification on a detail page.
    - **Consistent State:** 100% parity between data stored in the dashboard view and the order detail view [cite:source5].
    - **Reduced Polling Dependency:** The dashboard no longer relies on the 60-second poll for basic data consistency [cite:source4].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Status Management**
    - **User Intent:** An admin processes an order by moving it from "Pending" to "Ready" on the Order Detail page.
    - **Desired Experience:** After clicking save on the order detail, the user navigates back to the dashboard. The dashboard should instantly display the order in the "Ready" column without a loading spinner or manual refresh, because the storage update was synchronized the moment the save occurred [cite:source1, source5].

- **Scenario: Multi-Tab Monitoring**
    - **User Intent:** A manager keeps the dashboard open on one monitor to track throughput while a teammate processes individual orders on another screen or tab.
    - **Desired Experience:** As the teammate updates order statuses, the manager's dashboard tab should automatically update its counts and lists in real-time. This synchronization should leverage the browser's ability to communicate storage changes between tabs, bypassing the need for server-sent signals to travel across the network [cite:source1, source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** Converge all caching mechanisms for orders and the dashboard into a unified storage type that persists across browser sessions and tabs [cite:source1].
- **Requirement 2:** Implement a listener for browser-native storage change events that triggers a data revalidation whenever an order is modified in a different context [cite:source3].
- **Requirement 3:** Ensure that when the dashboard pre-populates the cache for an order detail page, it uses the same unified storage format to maintain a single source of truth [cite:source5, source1].
- **Requirement 4:** The dashboard must prioritize local storage events over the 60-second polling fallback for immediate UI updates [cite:source4].
- **Requirement 5:** Maintain the existing debounced refresh logic to prevent multiple rapid storage updates from causing UI flickering or excessive re-rendering [cite:source3].

---

## 4. Constraints & Guardrails

- **Storage Limits:** The solution must stay within the standard 5MB browser localStorage limit, purging old order data periodically to prevent overflow [cite:source2].
- **No Global State Library:** The solution must achieve synchronization using browser-native APIs and the existing storage-based persistence pattern rather than introducing a new state management framework [cite:source2].
- **Network Resilience:** While storage sync handles local tab communication, it must not interfere with existing server-side signals used for multi-user synchronization.
- **Data Privacy:** Cached order data must be cleared upon user logout to prevent unauthorized access in shared environments.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard and order detail pages utilize the same storage key and storage type (localStorage) [cite:source1].
- [ ] Updating an order status in Tab A causes the Dashboard in Tab B to refresh its view immediately without a manual refresh.
- [ ] The dashboard successfully revalidates its state in less than 500ms after a storage change is detected [cite:source3].
- [ ] Navigation from the dashboard to an order detail page continues to use cached data for instant loading [cite:source5].
- [ ] The 60-second polling fallback remains functional but is no longer the primary driver for cross-page consistency [cite:source4].

# Signal Alignment & Dashboard Revalidation

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users currently see outdated order information on the main dashboard after making changes on individual order pages [cite:source2]. This inconsistency persists until a manual refresh occurs or a 60-second fallback timer expires [cite:source6].
- **Business Goal:** Ensure data integrity across the core admin workflow to prevent operational errors caused by stale status information.
- **Hypothesis:** By aligning server-side broadcast triggers with order update actions and adding lifecycle-based revalidation, we can eliminate the stale data window without implementing a complex global state framework.
- **Success Metrics:**
    - Reduction in the average time-to-sync from 60 seconds to under 1.5 seconds.
    - 0% reported instances of "stale data" complaints from admin users regarding order status.
    - Successful dashboard refresh on 100% of navigations back from an order detail page.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Status Update**
    - **User Intent:** An administrator needs to process a high-priority order and immediately see the updated dashboard capacity.
    - **Desired Experience:** The user clicks into an order, updates its status to "Processed," and navigates back to the dashboard. The dashboard automatically displays the updated status and revised totals without the user needing to click a manual refresh button [cite:source2, source3].

- **Scenario: Multi-Tab Coordination**
    - **User Intent:** A user keeps the dashboard open in one browser tab while processing specific orders in another.
    - **Desired Experience:** When an order is saved in Tab B, Tab A (the dashboard) receives a background signal and updates its visual state immediately [cite:source5, source1]. This prevents the user from working with an outdated view of the kitchen or delivery queue.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** Every successful order modification (status change, item edit, or cancellation) must trigger a system-wide data refresh signal [cite:source2, source3].
- **Requirement 2:** The dashboard must maintain a continuous listener for real-time update signals while the application is active [cite:source1, source5].
- **Requirement 3:** The dashboard must execute a "freshness check" whenever it gains focus or a user navigates back to it, ensuring it isn't displaying cached data from a previous session [cite:source4, source6].
- **Requirement 4:** Data refreshes must be debounced to ensure that multiple rapid changes to a single order do not result in UI jitter or excessive network traffic [cite:source1].
- **Requirement 5:** The system must continue to provide a 60-second polling fallback as a secondary safety net for environments with unstable real-time connections [cite:source6].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Communication Method:** The solution must utilize the existing real-time broadcast infrastructure rather than introducing a new communication protocol [cite:source5].
- **No State Migration:** This project must not move existing session-based order storage into persistent local storage, as that is handled by alternative architectural proposals [cite:source4].
- **Performance:** Revalidation checks triggered on page focus must not block the user interface or introduce perceptible lag (max delay of 500ms for the check to initiate).
- **Scope Exclusion:** This initiative does not include implementing a global Redux or Zustand state manager; it focuses purely on signal-based synchronization.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Updating an order's status triggers the 'refresh' signal across all active admin sessions.
- [ ] The dashboard successfully updates its displayed data within 1 second of receiving a refresh signal.
- [ ] Navigating from a detail page back to the dashboard via the browser's "Back" button triggers a revalidation check.
- [ ] Returning to a hibernated dashboard tab triggers an automatic refresh to clear stale cached data.
- [ ] Rapid-fire updates (e.g., changing three items in 2 seconds) result in a single consolidated dashboard refresh rather than three separate loads.
- [ ] Real-time signal failures gracefully fallback to the 60-second polling interval without user intervention.

# Unified UI Responsiveness Layer

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The order detail page feels slow because it waits for API confirmation before updating the UI, unlike the dashboard which uses optimistic updates [cite:source1]. Furthermore, current detail page updates only modify top-level statuses, leaving nested item data out of sync [cite:source3].
- **Business Goal:** Improve operational efficiency and user satisfaction by making the order management interface feel instantaneous and reliable across all views.
- **Hypothesis:** Centralizing the state-patching logic into a shared utility will ensure consistent UI behavior, eliminate "jumpy" interface transitions, and reduce the effort required to implement responsive actions in the future [cite:source2].
- **Success Metrics:**
    - Zero perceived delay between clicking "Confirm Order" and the UI reflecting the status change.
    - 100% parity between dashboard and detail page state mutation logic.
    - Elimination of "Confirm Order" button flickering during state transitions [cite:source4].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Rapid Order Confirmation**
    - **User Intent:** An operator needs to confirm multiple orders quickly from the detail view to keep up with high volume.
    - **Desired Experience:** Upon clicking "Confirm," the order status and all associated item stages update immediately to the next logical state [cite:source3]. The user sees a clear "Processing" or "Confirmed" transition without the button simply vanishing or the page freezing while waiting for the server [cite:source4].

- **Scenario: Consistent Multi-View Management**
    - **User Intent:** A user starts an update on the dashboard and then navigates to the detail page to finish it.
    - **Desired Experience:** The user experiences the same "snappy" responsiveness on both pages because they share the same underlying logic [cite:source2]. Any manual edits to item fields feel instant thanks to standardized draft state handling [cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must provide a unified utility that allows any view to apply "optimistic patches" to order data before an API call completes [cite:source2].
- **Requirement 2:** Optimistic updates must support deep-syncing, ensuring that when an order status changes, related nested properties (like item production stages) update simultaneously [cite:source3].
- **Requirement 3:** The UI must support a "Transition State" for action buttons. Buttons should reflect an active request (e.g., loading spinner or disabled state) rather than disappearing immediately based on the new optimistic status [cite:source4].
- **Requirement 4:** The utility must handle API failures by rolling back the optimistic UI state to the last known-good server state.
- **Requirement 5:** Incorporate the "Draft State" pattern for text and selection inputs to ensure immediate visual feedback for all user edits [cite:source5].

---

## 4. Constraints & Guardrails
- **Architectural Constraint:** The solution must work within the existing manual state management framework; introducing external state management libraries (e.g., React Query) is prohibited [cite:source6].
- **UX Guardrail:** User actions must never lead to an "incognito" failure where the UI says one thing but the server says another without a clear error message.
- **Performance:** Applying an optimistic patch should occur in under 50ms to ensure the UI feels instantaneous.
- **Scope:** This initiative focuses on order and item mutations; general app settings or user profile mutations are out of scope.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The order detail page reflects status changes immediately upon user interaction.
- [ ] Nested items in the detail page table update their production stages optimistically when the parent order is confirmed [cite:source3].
- [ ] The "Confirm Order" button remains visible in a loading or disabled state until the API request resolves [cite:source4].
- [ ] The dashboard and detail pages share the exact same logic for applying order updates [cite:source2].
- [ ] Any failure in the background API request triggers a UI rollback and an error notification to the user.
- [ ] Input fields on the detail page use draft states to eliminate typing lag or selection delays [cite:source5].

# Dashboard Pattern Parity

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The order detail page currently feels slow and disconnected because it waits for server confirmation before updating the UI, or provides only partial updates that leave the item table in an outdated state [cite:source1, source2].
- **Business Goal:** Increase operational speed and reduce user frustration by providing a responsive, "instant-feel" interface that mirrors the performance of the main order dashboard [cite:source1, source4].
- **Hypothesis:** Adopting the dashboard's optimistic patching and draft state patterns will eliminate perceived latency and prevent users from re-triggering actions due to missing feedback [cite:source5, source6].
- **Success Metrics:**
    - Zero lag reported during order confirmation or item routing actions.
    - 100% consistency in UI behavior between the Dashboard list and Order Detail view.
    - Elimination of UI "pops" where item statuses jump back and forth during server sync.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Confirming a Complex Order**
    - **User Intent:** The administrator needs to move an entire order to the next stage quickly.
    - **Desired Experience:** Upon clicking "Confirm," the order status and every individual line item in the table update to the new stage immediately [cite:source2]. Instead of the button just disappearing, it shows a brief "Confirmed" state while the server sync happens in the background [cite:source3].

- **Scenario: Adjusting Item Routing**
    - **User Intent:** The user needs to change the processing stage or destination for a specific item within an order.
    - **Desired Experience:** As soon as a new value is selected from a dropdown or typed into a field, the UI reflects that change instantly as a "draft" state [cite:source5]. The user can move on to the next item without waiting for a loading spinner or a page refresh.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** Implement deep optimistic patching where top-level order changes (like status updates) are immediately reflected in all nested item views and tables [cite:source2, source4].
- **Requirement 2:** Adopt a draft-state model for all editable inputs (selects, text fields), ensuring UI elements are bound to local state for immediate feedback [cite:source5].
- **Requirement 3:** Ensure action buttons (Confirm, Route, Edit) persist with active loading or success indicators until the server operation is fully reconciled [cite:source3].
- **Requirement 4:** Implement manual state reconciliation that merges server responses back into the local state without resetting the entire page view [cite:source4, source6].
- **Requirement 5:** Provide clear visual cues when the UI is in a "draft" or "syncing" state to manage user expectations during rare high-latency periods.

---

## 4. Constraints & Guardrails
- **Manual State Management:** All updates must be implemented using existing manual state patterns; the introduction of external state management libraries (e.g., React Query, SWR) is out of scope [cite:source6].
- **UI Parity:** The visual indicators for loading and draft states must match the styling already established in the Dashboard [cite:source4, source5].
- **Conflict Resolution:** If a server request fails, the UI must gracefully roll back the optimistic change and present a clear error message.
- **No Global Refactoring:** This initiative is focused on the Order Detail experience; creating a unified mutation utility across the entire app is considered a separate architectural effort.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Clicking "Confirm Order" immediately updates the order status label and all item stage labels in the table [cite:source2].
- [ ] The "Confirm Order" button displays a "Success" or "Processing" state rather than disappearing instantly [cite:source3].
- [ ] Selecting a value from an item-level dropdown reflects the change in the UI in <100ms [cite:source5].
- [ ] The UI does not "flicker" or reset scroll position when the background server response is received [cite:source4].
- [ ] Error states are displayed correctly if an optimistic update fails to persist to the server.

# Targeted UX Feedback Patch

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The order detail page feels unresponsive because the items table lags behind the order status during confirmation, and the primary action button disappears before the request completes [cite:source1, source2].
- **Business Goal:** Improve the perceived speed and reliability of the admin interface, ensuring staff feel confident that their actions are being processed immediately [cite:source4].
- **Hypothesis:** By implementing deep optimistic updates and maintaining button feedback, we can eliminate the perceived "wait time" for the most critical action on the detail page.
- **Success Metrics:**
    - Zero reported instances of users double-clicking or refreshing the page because they "thought it didn't work."
    - UI updates for all item stages occur in under 100ms from the point of interaction.
    - Positive feedback from operations staff regarding the "snappiness" of the order confirmation flow.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Confirming a Complex Order**
    - **User Intent:** An administrator needs to move an order with 20+ line items to the next stage of fulfillment.
    - **Desired Experience:** Upon clicking "Confirm Order," the user sees the order status change to "Confirmed" and every item in the table immediately switches to the new fulfillment stage [cite:source1]. They see a clear "Confirming..." indicator on the button so they know the system is working, rather than the button simply vanishing and leaving them to guess if the action was registered [cite:source2].

- **Scenario: Handling a Network Interruption**
    - **User Intent:** Ensure the UI doesn't display incorrect data if a confirmation fails.
    - **Desired Experience:** The UI optimistically updates to the new state. If the server request fails, the system should gracefully revert the item stages and order status to their previous values and notify the user, rather than leaving the interface in a "desynchronized" state compared to the database [cite:source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must perform a deep optimistic update that synchronizes both the order-level status and the individual stages of all associated line items [cite:source1].
- **Requirement 2:** The "Confirm Order" action must maintain a visual presence (e.g., a disabled or loading state) until the server responds, ensuring the user has constant feedback [cite:source2].
- **Requirement 3:** The UI must maintain internal consistency between the order status and item stages during the pending state of the API request [cite:source3].
- **Requirement 4:** Error handling must include a rollback mechanism that reverts the optimistic state to the last known-good server state if the request fails.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Manual State Management:** The solution must be implemented using existing manual state patterns, as the application does not currently support high-level data-fetching libraries [cite:source5].
- **Scoped Impact:** This patch is strictly limited to the "Confirm Order" action; it does not extend to general order edits or line-item adjustments (which are covered by broader architectural proposals).
- **Performance:** Optimistic updates must not block the main thread or cause visible layout shifts in the items table.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Clicking "Confirm Order" instantly updates the order status label in the header.
- [ ] Clicking "Confirm Order" instantly updates the "Stage" column for all items in the order table [cite:source1].
- [ ] The confirmation button remains visible but in a non-interactive "Processing" or "Loading" state until the API returns [cite:source2].
- [ ] If the API request fails, the UI reverts all item stages and the order status to their original values without requiring a page refresh.
- [ ] No full-page "loading spinner" is triggered for the optimistic phase of the update [cite:source3].

# Robust Manifest Generation

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users currently export shipment manifests that only contain order numbers [cite:source2], forcing them to manually cross-reference the dashboard UI to identify which orders are actually ready for shipment [cite:source6].
- **Business Goal:** Improve operational efficiency in the warehouse by providing a "source of truth" export that includes readiness status and item-level metadata.
- **Hypothesis:** Adopting a robust, flattened data pattern for exports will reduce shipment preparation time and eliminate data entry errors caused by manual status lookups.
- **Success Metrics:**
    - 100% parity between the "Status" shown in the Dashboard UI and the exported Excel manifest [cite:source3].
    - Successful migration of shipment logic from the dashboard page to shared system utilities [cite:source1, source4].
    - Export tool supports high-volume datasets using the standardized flattening pattern [cite:source5].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: High-Volume Manifest Preparation**
    - **User Intent:** A warehouse manager needs to generate a loading manifest for a carrier containing 50+ shipments.
    - **Desired Experience:** The manager triggers the export and receives a structured file where each row clearly indicates whether a shipment is "Complete" or "Partial" [cite:source3]. They can immediately filter out incomplete orders without returning to the web admin interface to check individual order statuses [cite:source6].

- **Scenario: Logistics Data Reconciliation**
    - **User Intent:** A logistics analyst needs to audit the number of items processed versus the total items ordered across a week of shipments.
    - **Desired Experience:** The exported file provides a robust set of columns including "Ready Count" and "Total Count" [cite:source3]. Because the data uses a flattened architecture [cite:source5], the analyst can perform pivot-table analysis directly on the export without manual data cleaning.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must export a multi-column manifest including Order Number, Shipment Status, Ready Item Count, and Total Item Count [cite:source3].
- **Requirement 2:** Export logic must utilize a flattened data model to ensure compatibility with high-volume data processing and external logistics tools [cite:source5].
- **Requirement 3:** Shipment status logic (Complete vs. Partial) must be unified so that the export and the UI dashboard always display identical information [cite:source3, source6].
- **Requirement 4:** The export functionality must be moved to a shared system utility to allow other modules (e.g., reports, vendor portals) to generate identical manifests [cite:source4].

---

## 4. Constraints & Guardrails
- **Performance:** The export generation must not block the user's ability to continue using the dashboard while the file is being prepared.
- **Data Privacy:** Exports must only include shipment-related metadata; no customer PII (Personal Identifiable Information) should be included unless explicitly required for the manifest.
- **Logic Reuse:** The implementation must refactor existing local UI logic rather than creating a duplicate set of status rules [cite:source4].
- **Format:** The output must remain in XLSX format to ensure compatibility with existing warehouse workflows [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The exported Excel file contains columns for "Status", "Ready Items", and "Total Items" in addition to the Order Number [cite:source3].
- [ ] The shipment status (e.g., "Complete" or "Partial") in the export matches the logic used in the Dashboard summary cards [cite:source3].
- [ ] Export logic is successfully extracted from the dashboard page and placed into a shared library utility [cite:source1, source4].
- [ ] The manifest correctly handles orders with zero items or cancelled items without crashing the export process.
- [ ] Large exports (100+ orders) generate successfully without browser timeouts or memory errors [cite:source5].

# Standardized Shipment Reporting

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current shipment Excel export is limited to a single column of order numbers [cite:source1]. Administrators must manually cross-reference the web dashboard to determine which orders are complete or partial, as this readiness data is available in the UI but missing from the export [cite:source2].
- **Business Goal:** Improve operational efficiency for warehouse and logistics teams by providing actionable shipment status data directly within exported reports.
- **Hypothesis:** Centralizing the shipment summary logic and enriching the export will eliminate the need for manual status lookups and reduce fulfillment errors [cite:source2, source3].
- **Success Metrics:**
    - 100% parity between the 'Shipment Status' displayed in the UI and the status provided in the Excel export.
    - Successful migration of local shipment helpers to a shared utility accessible by both UI and export modules [cite:source4].
    - Zero reports of status discrepancies between the dashboard and generated reports.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Batch Fulfillment Verification**
    - **User Intent:** A logistics manager wants to verify which orders in a specific batch are ready for pickup.
    - **Desired Experience:** The manager selects a group of orders on the dashboard and clicks export. The resulting Excel file contains not just the order numbers, but also a "Status" column showing "Complete" or "Partial" and a "Ready Items" column showing exactly how many items are prepared (e.g., "3/5"). This allows them to hand off a complete manifest to the carrier immediately [cite:source2].

- **Scenario: Discrepancy Auditing**
    - **User Intent:** An admin needs to identify why certain orders haven't shipped yet.
    - **Desired Experience:** The admin exports the daily shipment list. By sorting the new "Status" column, they can instantly isolate all "Partial" orders and see the specific item counts to determine which items are missing from inventory, rather than clicking into every order individually in the web interface [cite:source2].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The shipment Excel export must include a 'Shipment Status' column (e.g., Ready, Partial, Shipped) [cite:source2].
- **Requirement 2:** The export must include 'Ready Count' and 'Total Count' columns to reflect the fulfillment progress of each order [cite:source2].
- **Requirement 3:** The logic used to calculate shipment readiness must be shared between the web dashboard and the export tool to prevent data drift [cite:source3].
- **Requirement 4:** Status labels in the export must be human-readable and match the terminology used in the administrative dashboard [cite:source2].
- **Requirement 5:** The system must support exporting multiple enriched orders in a single batch without loss of data integrity [cite:source1].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Consistency:** The export must use the same underlying calculation for "Ready Count" that is currently displayed in the dashboard summary [cite:source2].
- **Performance:** The addition of readiness calculations must not increase the time to generate an export by more than 20% compared to the current single-column export.
- **File Format:** The output must remain in the standard .xlsx format to ensure compatibility with existing logistics tools [cite:source1].
- **Scope Limitation:** This initiative focuses on enriching the existing shipment export and does not include creating new manifest types or complex data flattening patterns.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The generated Excel file contains columns for 'Order Number', 'Status', 'Items Ready', and 'Total Items'.
- [ ] The 'Status' and 'Items Ready' values in the export exactly match the 'Shipment Summary' shown in the web admin dashboard for any given order [cite:source2].
- [ ] Readiness calculation logic is centralized in a shared utility module rather than residing solely within the dashboard page [cite:source3, source4].
- [ ] The export handles batches of 100+ orders without timing out or producing malformed files.
- [ ] UI labels such as "Complete" or "Partial" are exported as plain text strings in the status column.

# Quick Status Patch for Shipment Exports

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current shipment Excel export provides only order numbers, forcing administrative users to manually cross-reference the web dashboard to determine which shipments are ready for fulfillment [cite:source1].
- **Business Goal:** Increase operational efficiency for warehouse and logistics teams by providing readiness data in bulk export formats.
- **Hypothesis:** Adding the calculated shipment status to the export tool will reduce the time spent on manual data verification and decrease fulfillment errors.
- **Success Metrics:**
    - 100% of exported shipment files include a valid 'Status' column.
    - Reduced user reports regarding missing data in the Excel export tool.
    - Shipment status in exports consistently matches the 'itemsReadyLabel' displayed in the UI [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Bulk Fulfillment Planning**
    - **User Intent:** A logistics manager needs to identify all "Complete" orders from a batch of 50 to prepare for immediate shipping.
    - **Desired Experience:** The manager selects the orders in the dashboard and clicks export. The resulting spreadsheet includes a 'Status' column that clearly marks orders as 'Complete' or 'Partial', allowing them to filter the list in seconds rather than checking each row in the web interface [cite:source3, source4].

- **Scenario: Identifying Shipment Blockers**
    - **User Intent:** An admin user wants to see which orders are stalled due to missing items.
    - **Desired Experience:** Upon exporting the shipment list, the user can see the 'Partial' status for specific orders, prompting them to investigate those specific shipment summaries in the dashboard for detail on 'readyCount' vs 'totalCount' [cite:source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The Excel export tool must include a new column labeled 'Status' adjacent to the 'Order Number' column [cite:source2].
- **Requirement 2:** The 'Status' column must reflect the calculated readiness state (e.g., Complete, Partial) for each shipment [cite:source3].
- **Requirement 3:** The status data in the export must be derived from the same logic used to generate the dashboard's shipment summary labels [cite:source3].
- **Requirement 4:** The export functionality must maintain its existing performance profile for small-to-medium batches of orders.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Local Scope:** To maintain the 'Quick Fix' nature, logic changes are restricted to the dashboard export flow and should not involve global refactoring of export utilities [cite:source4].
- **Data Granularity:** This patch is limited to the 'Status' label; detailed item counts (e.g., '3 of 5 items ready') are out of scope for this version [cite:source4].
- **UI Consistency:** The terminology used in the Excel file must exactly match the terminology used in the dashboard UI to avoid user confusion [cite:source3].
- **No Schema Changes:** The fix should use existing calculated data and must not require changes to the underlying database schema.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The generated .xlsx file contains two distinct headers: "Order Number" and "Status".
- [ ] The "Status" column accurately populates with labels such as "Complete" or "Partial" for every row in the export [cite:source3].
- [ ] Exporting a batch of 100 shipments takes no more than 2 seconds longer than the current implementation.
- [ ] The export logic successfully handles orders with no items or null statuses without crashing the dashboard page.
- [ ] The 'Status' label in the Excel file is human-readable and matches the localized string shown in the UI summary [cite:source3].

# Scalable Actions Menu & Enhanced UX for Order Management

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The order detail page lacks essential management controls, forcing administrators to navigate back to the main dashboard to perform actions like order cancellation [cite:source8]. Furthermore, existing actions rely on unstyled browser prompts which degrade the professional user experience [cite:source2].
- **Business Goal:** Streamline order management workflows by providing a centralized, extensible UI for administrative actions directly within the order detail view.
- **Hypothesis:** Implementing a unified "Actions" menu will reduce navigation clicks by 40% for order-level updates and provide a scalable foundation for future features without cluttering the interface.
- **Success Metrics:**
    - 100% of order-level actions (Cancel, Confirm, etc.) are accessible via the new menu.
    - Zero reliance on `window.prompt` for cancellation reason inputs [cite:source2].
    - Parity of administrative controls between the main dashboard and the detail page [cite:source3, source8].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Administrative Order Cancellation**
    - **User Intent:** An Admin needs to cancel an order after reviewing its specific manufacturing items on the detail page.
    - **Desired Experience:** While viewing the order details, the Admin opens a clearly labeled "Actions" menu [cite:source1]. They select "Cancel Order," which triggers a clean, branded modal asking for a cancellation reason. After submitting, they see the UI update instantly to a "Cancelled" state with appropriate visual indicators [cite:source5, source7] without ever leaving the page.

- **Scenario: Feature Extensibility**
    - **User Intent:** A Product Manager wants to add a new "Re-prioritize Order" action to the system.
    - **Desired Experience:** Because the system uses a scalable menu and shared logic [cite:source4], the new action can be added to the dropdown menu without requiring a redesign of the page header or action row, maintaining UI consistency across both the dashboard and detail views.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must provide a unified "Actions" dropdown menu located prominently in the order detail header or action row [cite:source1].
- **Requirement 2:** Users must be presented with a custom-themed modal dialog for cancellation reasons, replacing the native browser prompt [cite:source2].
- **Requirement 3:** The cancellation workflow must allow for an optional or mandatory text reason that is persisted to the system record [cite:source6].
- **Requirement 4:** Order status updates must reflect optimistically in the UI to provide immediate feedback while the background operation completes [cite:source5].
- **Requirement 5:** Access to the Actions menu must be restricted based on user roles, matching existing permission logic for Admins and Managers [cite:source3].
- **Requirement 6:** Status visualizations in the detail page must utilize the established system-wide styling for consistency [cite:source7].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Consistency:** The shared logic used for the detail page must be compatible with the dashboard's existing action handlers to prevent divergent behaviors [cite:source4].
- **State Management:** Cancellation must trigger the full cascade of state changes, including clearing worker assignments and updating item-level workflow statuses [cite:source6].
- **UI Layout:** The menu must gracefully handle future growth (up to 5-7 actions) without obstructing manufacturing item details or status pills [cite:source1].
- **Rollback:** In the event of a network failure during action submission, the UI must gracefully roll back the optimistic update and notify the user.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The "Actions" menu is visible on the order detail page for authorized users [cite:source3, source8].
- [ ] Selecting "Cancel Order" opens a custom modal, not a browser prompt [cite:source2].
- [ ] Successful cancellation updates the order status pill to "Cancelled" using the correct CSS class [cite:source7].
- [ ] The cancellation reason is correctly saved and visible in the order record [cite:source6].
- [ ] The UI remains responsive and provides immediate feedback through optimistic updates [cite:source5].
- [ ] The dropdown menu supports at least one additional action (e.g., 'Confirm') to demonstrate scalability.

# Reliable Shared Action Logic for Order Cancellation

## 1. Context & Objectives

- **Problem Statement:** Admin and Managers currently face a disjointed workflow where they must leave the Order Detail page and return to the main dashboard to cancel an order [cite:source10]. This is due to the lack of cancellation UI and the fact that action logic is duplicated or trapped within specific page components [cite:source1, source7].
- **Business Goal:** Standardize order management operations across the platform to improve administrative efficiency and reduce code maintenance overhead.
- **Hypothesis:** By refactoring order actions into a shared logic layer, we can safely expose the cancellation feature on the detail page while ensuring behavior, validation, and state updates remain perfectly synchronized with the dashboard [cite:source8, source11].
- **Success Metrics:**
    - Zero discrepancy in cancellation behavior between the Dashboard and Detail views.
    - 100% of order-level actions on the Detail page powered by the shared logic hook.
    - Successful deployment of the 'Cancel' button in the Detail page action row [cite:source5].

---

## 2. User Scenarios

- **Scenario: Review and Revoke**
    - **User Intent:** An administrator reviewing a specific order's manufacturing progress decides the order must be halted immediately.
    - **Desired Experience:** Without navigating away from the order's manufacturing data, the user clicks a "Cancel" button located in the primary action row [cite:source5]. They provide a reason via a standard prompt [cite:source2], and the UI immediately reflects the "Cancelled" status [cite:source4, source9].
- **Scenario: Handling Sync Failures**
    - **User Intent:** An admin attempts to cancel an order during a period of poor connectivity.
    - **Desired Experience:** The system optimistically shows the order as cancelled [cite:source4]. When the background request fails, the shared logic automatically rolls the status back to its previous state and notifies the user, ensuring the detail page doesn't show stale or incorrect data [cite:source4].

---

## 3. Functional Requirements

- **Requirement 1:** The Order Detail page must include a "Cancel Order" button within the existing action row [cite:source5].
- **Requirement 2:** All order status transitions (specifically cancellation) must be handled by a centralized logic hook to prevent duplication [cite:source7, source8].
- **Requirement 3:** The cancellation process must capture a user-provided reason before executing the update [cite:source2].
- **Requirement 4:** Upon cancellation, the system must transition the order status and all associated manufacturing items to 'cancelled' [cite:source3, source6].
- **Requirement 5:** Worker assignments associated with the order's items must be cleared automatically upon successful cancellation [cite:source3].
- **Requirement 6:** The interface must use optimistic updates to provide immediate visual feedback to the user [cite:source4].

---

## 4. Constraints & Guardrails

- **UX Consistency:** The cancellation flow must utilize the existing `window.prompt` pattern for reason entry to maintain consistency with the dashboard and keep implementation scope contained [cite:source2].
- **Security:** The cancellation action must only be visible and executable by users with Admin or Manager roles [cite:source1].
- **Visual Standards:** Status changes must be visualized using the existing `status-pill` CSS architecture [cite:source9].
- **API Integration:** Must use the existing `PATCH /api/orders/${orderId}` endpoint with the standard action payload [cite:source2].

---

## 5. Acceptance Criteria

- [ ] A "Cancel Order" button is visible in the action row of the Order Detail page for authorized users.
- [ ] Clicking the button triggers a prompt asking for a cancellation reason.
- [ ] Submitting a reason triggers an optimistic update where the order status pill changes to "Cancelled" immediately.
- [ ] The shared logic successfully hits the API with the correct `cancelReason` and `action: 'cancel'` payload.
- [ ] If the API call fails, the UI status pill reverts to the previous status without requiring a page refresh.
- [ ] Order items are verified as 'cancelled' in the database and manufacturing worker assignments are cleared after the action is performed.
- [ ] The logic refactor is verified to be shared between the Dashboard side-panel and the Detail page.

# Quick Action Row Integration

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admins currently cannot cancel an order while viewing its details, forcing them to return to the main dashboard or use a side panel, which disrupts the management workflow.
- **Business Goal:** Increase operational efficiency for order managers by centralizing all critical order lifecycle actions on the detail page.
- **Hypothesis:** Adding a direct cancellation action to the detail page will reduce the average time spent on order lifecycle management and decrease navigation friction.
- **Success Metrics:**
    - 100% of order-level actions available on the dashboard are also available on the detail page.
    - Positive feedback from operations staff regarding reduced navigation steps.
    - Successful processing of cancellation reasons through the existing API schema.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Direct Order Management**
    - **User Intent:** An Admin is reviewing an order's item list and manufacturing status and decides the order must be cancelled due to a stock issue.
    - **Desired Experience:** Without leaving the page, the user clicks a button in the order header, provides a reason, and sees the page status immediately update to 'Cancelled' [cite:source1, source5].
- **Scenario: Permission-Based Access**
    - **User Intent:** A standard view-only user or worker accesses the order detail page.
    - **Desired Experience:** The 'Cancel Order' action is not visible to them, preventing unauthorized state changes [cite:source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must display a 'Cancel Order' button within the primary action row of the order summary section [cite:source1].
- **Requirement 2:** The cancellation button must trigger a prompt requesting a 'Cancellation Reason' from the user [cite:source2].
- **Requirement 3:** The system must validate that a reason is provided before proceeding with the cancellation request [cite:source2].
- **Requirement 4:** Upon confirmation, the system must trigger a status update to the server including the order ID and the provided reason [cite:source2].
- **Requirement 5:** The interface must use optimistic UI updates to show the 'Cancelled' status pill immediately while the server processes the request [cite:source3, source6].
- **Requirement 6:** If the server update fails, the interface must revert to the previous status and inform the user [cite:source3].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Visual Consistency:** The button must use the existing 'danger' styling (e.g., red color/borders) to match the dashboard's cancellation UI [cite:source4].
- **Logic Duplication:** To maintain a Small (S) delivery size, this solution will replicate existing inline logic rather than requiring a full architectural refactor of shared components.
- **Interaction Pattern:** The solution will use the native browser prompt for input to ensure consistency with current admin dashboard patterns [cite:source2].
- **Role Restriction:** The action must only be visible/executable by users with Admin or Manager level permissions [cite:source4].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The 'Cancel Order' button is visible in the order summary panel on the detail page [cite:source1].
- [ ] Clicking the button opens a prompt asking for a cancellation reason [cite:source2].
- [ ] Submitting a reason correctly triggers a 'cancelled' status transition on the server [cite:source2, source5].
- [ ] The order status pill on the page updates to 'Cancelled' using the standard system styling [cite:source5, source6].
- [ ] All worker assignments associated with the order are cleared upon successful cancellation.
- [ ] The action is hidden or disabled for non-admin users [cite:source4].

# Enterprise Audit & Config Framework

## 1. Context & Objectives

- **Problem Statement:** Operational data and wage attributions are frequently lost or made inaccessible due to automatic ID nullification [cite:source1], restrictive 48-hour pruning routines [cite:source3], and conflicting timezone logic between global servers and local factories [cite:source2].
- **Business Goal:** Provide an enterprise-grade auditing and configuration layer that ensures data integrity and financial transparency for high-volume manufacturing environments.
- **Hypothesis:** By decoupling worker attribution from active item state and allowing regional timezone customization, we will eliminate the "vanishing data" problem and reduce administrative overhead by 30%.
- **Success Metrics:**
    - Zero data loss incidents reported due to worker ID nullification [cite:source1][cite:source4].
    - 100% of pruned historical records are searchable and viewable via the Archive UI [cite:source3].
    - Dashboard reporting windows perfectly align with local factory shifts across different geographic regions [cite:source2].

---

## 2. User Scenarios

- **Scenario: Reconciling Weekly Wages**
    - **User Intent:** A factory manager needs to verify work completed five days ago to process weekly payouts.
    - **Desired Experience:** The manager opens the Archive Management UI, selects the date range from last week, and immediately sees all completed items and the workers who performed them, even though those items were pruned from the active dashboard days ago [cite:source3][cite:source5].

- **Scenario: Night Shift Reporting**
    - **User Intent:** A supervisor in IST (India Standard Time) needs to see "Today's" production totals at 2:00 AM local time.
    - **Desired Experience:** Instead of seeing an empty dashboard due to a UTC midnight reset [cite:source2], the supervisor sees accurate, continuous data for their local shift because they have configured their reporting timezone to IST in the regional settings.

- **Scenario: Auditing Disputed Records**
    - **User Intent:** An administrator needs to investigate why a specific order is missing worker attribution.
    - **Desired Experience:** The administrator accesses the Activity Ledger and sees a permanent audit trail of every stage transition, including the worker ID, even if the item has since moved to a 'terminal' stage that would normally nullify the worker link [cite:source1][cite:source4].

---

## 3. Functional Requirements

- **Requirement 1:** The system must maintain a permanent Activity Ledger for all item stage transitions that persists worker IDs regardless of the item's current status [cite:source1][cite:source4].
- **Requirement 2:** Users must be able to configure a "Reporting Timezone" at the organizational or regional level to control when daily dashboard filters reset [cite:source2].
- **Requirement 3:** A dedicated Archive Management UI must be provided to search, filter, and view data that has been moved out of the active operational state [cite:source3][cite:source5].
- **Requirement 4:** The persistence layer must be updated to ensure relational links between workers and items are not severed during routine data pruning or synchronization [cite:source4].
- **Requirement 5:** Historical wage reports must be exportable directly from the Archive UI for financial reconciliation.

---

## 4. Constraints & Guardrails

- **Performance:** Archive UI searches must be paginated and isolated from the active operational database to ensure no performance degradation for real-time factory floor apps.
- **Data Privacy:** Access to the Archive Management UI and Activity Ledger must be restricted to users with 'Manager' or 'Admin' roles.
- **Immutability:** Once an entry is written to the Activity Ledger, it must be immutable to prevent retroactive tampering with wage data.
- **Scope:** This framework replaces the existing 48-hour pruning logic [cite:source3] with a structured archival process, but does not eliminate the need for periodic data cleanup to manage storage costs.

---

## 5. Acceptance Criteria

- [ ] The Activity Ledger accurately captures worker IDs for 100% of completed tasks, confirmed via test transactions [cite:source1].
- [ ] Dashboards updated at 12:00 AM in the configured regional timezone rather than 5:30 AM IST/00:00 UTC default [cite:source2].
- [ ] Orders older than 48 hours that meet the 'shipped' or 'cancelled' criteria are successfully retrieved and displayed in the Archive UI [cite:source5].
- [ ] Relational links between workers and items remain intact in the database even after the item is moved to an archive status [cite:source4].
- [ ] The system supports at least three different regional timezone configurations simultaneously without cross-region data leakage.

# Resilient Activity Ledger

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Wage data for factory workers frequently disappears or resets incorrectly because worker identity is deleted when tasks finish [cite:source1], and timezone mismatches between backend and mobile apps cause data to fall into the wrong daily buckets [cite:source2].
- **Business Goal:** Ensure accurate, permanent wage attribution for all completed work to maintain worker trust and operational transparency.
- **Hypothesis:** By creating an immutable ledger that records work events independently of order status, we can prevent data loss during state changes [cite:source1] and archival routines [cite:source3].
- **Success Metrics:**
    - Zero reports of "missing" wages for tasks completed within the last 30 days.
    - 100% consistency between 'Yesterday' and 'Today' buckets across mobile and web interfaces.
    - Elimination of the 5:30 AM IST "data reset" phenomenon [cite:source2].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: End-of-Shift Wage Verification**
    - **User Intent:** A factory worker wants to verify their total earnings for the current day before leaving the factory at 7:00 PM IST.
    - **Desired Experience:** The system correctly attributes every task they completed, even if the order was marked as "Shipped" and synchronized immediately. The totals match exactly what they tracked manually, with no records lost to ID nullification [cite:source1].
- **Scenario: Morning Performance Review**
    - **User Intent:** A manager reviews the previous day's output at 8:00 AM IST to finalize daily payroll.
    - **Desired Experience:** Because the system now recognizes IST as the standard reporting day, the "Yesterday" view shows all work from the previous full factory shift, rather than resetting at UTC midnight (5:30 AM IST) [cite:source2].
- **Scenario: Reconciling Older Records**
    - **User Intent:** A worker queries a payment discrepancy from three days ago.
    - **Desired Experience:** Even though the orders have been pruned from the active dashboard to save system memory [cite:source3, source4], the system fetches the specific activity from the ledger, allowing the manager to see exactly who did the work and when.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must record an immutable entry for every work assignment and completion event that remains intact even if the primary item record is updated or deleted [cite:source1].
- **Requirement 2:** All date-based filtering and daily rollups must be calculated using Indian Standard Time (IST) to match physical factory operating hours [cite:source2].
- **Requirement 3:** Worker-to-item associations must be preserved permanently in the ledger, specifically bypassing the logic that currently nullifies IDs upon stage completion [cite:source1].
- **Requirement 4:** The reporting interface must support on-demand fetching of ledger records older than 48 hours, bridging the gap created by automatic pruning [cite:source3].
- **Requirement 5:** The system must reconcile mobile synchronization events against the ledger to prevent duplicate or missing entries during offline-to-online transitions.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Volume:** The activity ledger should store only essential attribution data (Worker ID, Task, Timestamp, Status) to prevent excessive growth compared to the full order state.
- **Consistency:** Ledger entries must be generated at the moment of state transition to ensure the "truth" is captured before any potential data pruning occurs [cite:source3].
- **Reporting Only:** The ledger is a read-only historical record; it should not be used for real-time order routing or inventory management logic.
- **Privacy:** Wage and activity data must only be visible to the specific worker and authorized administrative staff.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Completed items retain their worker attribution in the database even after moving to "Shipped" or "Cancelled" status [cite:source1, source4].
- [ ] Daily totals do not change or reset when the clock strikes 12:00 AM UTC (5:30 AM IST) [cite:source2].
- [ ] Managers can generate a report for a specific worker covering a 7-day period, including items that have been archived [cite:source3].
- [ ] The mobile app and web dashboard display identical values for "Items Completed Today" regardless of the user's browser timezone.
- [ ] The system handles high-frequency updates (multiple workers finishing tasks simultaneously) without dropping ledger entries.

# Operational Reality Alignment

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Factory workers and managers currently experience data loss where completed work 'disappears' or worker attribution is wiped due to conflicting timezone logic (UTC vs IST) and aggressive data pruning routines [cite:source1][cite:source2].
- **Business Goal:** Ensure 100% accuracy and visibility of wage-related data for the current work week to maintain worker trust and streamline payroll verification.
- **Hypothesis:** By standardizing the system on Indian Standard Time (IST) and extending the data retention window, we will eliminate the '5:30 AM reset' confusion and the loss of historical records during the weekly payroll cycle.
- **Success Metrics:**
    - 0% rate of 'assignedWorkerId' being nullified for completed items in the active window.
    - Dashboard 'Yesterday' filters consistently show 24 hours of IST data without a 5.5-hour offset error.
    - Workers can view their own production history for at least 7 rolling days.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The Morning Shift Review**
    - **User Intent:** A production manager arrives at 7:00 AM IST and wants to review the total output from 'Yesterday'.
    - **Desired Experience:** The manager selects the 'Yesterday' filter and sees all items completed until midnight IST. Unlike the previous system, the data does not 'reset' or shift at 5:30 AM IST (UTC midnight), ensuring the morning report matches the actual previous day's production [cite:source2].

- **Scenario: Weekly Wage Verification**
    - **User Intent:** A worker wants to verify the items they finished 4 days ago to ensure their weekly payout is correct.
    - **Desired Experience:** The worker opens their history on the mobile app. Even though the items are in a terminal 'shipped' state, they are still visible because the system now retains active records for 7 days rather than deleting them after 48 hours [cite:source3][cite:source4].

- **Scenario: Post-Completion Attribution**
    - **User Intent:** A manager needs to check who performed the 'Finishing' stage on an order that was shipped three days ago.
    - **Desired Experience:** When viewing the order details, the worker's name is still clearly associated with the completed stage. The system has stopped the practice of wiping the worker ID once the item leaves the active assembly stages [cite:source1][cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must preserve the association between a worker and an item indefinitely, or at least until the record is fully archived, regardless of whether the stage is active or complete [cite:source1].
- **Requirement 2:** All date-based filtering logic (e.g., 'Today', 'Yesterday') must be calculated using the GMT+5:30 (IST) offset to align with factory floor operations [cite:source2].
- **Requirement 3:** The active data window (the duration before records are moved to long-term storage/archives) must be increased from 48 hours to 168 hours (7 days) [cite:source3][cite:source4].
- **Requirement 4:** Terminal statuses (e.g., 'Shipped', 'Cancelled') must remain visible in the standard dashboard views for the duration of the 7-day active window.

---

## 4. Constraints & Guardrails
- **No New Infrastructure:** This solution must be achieved by modifying existing logic and constants; the introduction of new database tables or ledger systems is excluded (see sibling option 'Resilient Activity Ledger').
- **Fixed Timezone:** The system will be hardcoded to IST for all users; per-user or per-region timezone configuration is out of scope [cite:source2].
- **Storage Impact:** Extending the pruning window from 2 to 7 days will increase the memory/state footprint; the system must remain performant with ~3.5x more active records.
- **Retroactive Correction:** This update will not recover data where 'assignedWorkerId' has already been nullified in the database [cite:source5].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Completed order items in the database retain their `workerId` and do not show as `undefined` or `null` [cite:source1].
- [ ] The dashboard 'Yesterday' filter correctly captures work done between 00:00:00 and 23:59:59 IST [cite:source2].
- [ ] Orders marked as 'Shipped' on a Monday remain visible in the standard active dashboard until the following Monday [cite:source4].
- [ ] Mobile app syncs do not overwrite backend worker assignments with null values during state reconciliation [cite:source1].
- [ ] The '5:30 AM reset' behavior where 'Today's' data becomes 'Yesterday's' data mid-morning is eliminated [cite:source2].

# Server-Side Batch Payroll Reporting

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admins currently lack a way to export granular wage data for payroll, forcing them to manually transcribe data or take screenshots from individual worker profiles [cite:source6]. Existing exports are limited to productivity trends and lack the itemized financial details required for offline accounting [cite:source3].
- **Business Goal:** Automate the payroll data collection process to reduce administrative overhead and ensure 100% accuracy in worker payouts.
- **Hypothesis:** Implementing a server-side batch reporting service will allow admins to process payroll for the entire workforce in a single action, scaling beyond the current browser-side memory limitations [cite:source1].
- **Success Metrics:**
    - Reduction in time spent on weekly payroll processing from hours to minutes.
    - 100% parity between exported totals and dynamic system calculations [cite:source4].
    - Zero browser crashes when exporting datasets exceeding 1,000 transaction rows.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: End-of-Month Batch Payroll**
    - **User Intent:** An administrator needs to calculate the total monthly earnings for all 50+ workers to initiate bank transfers.
    - **Desired Experience:** The admin navigates to a bulk dashboard, selects the previous month, and clicks "Export Team Payroll." The system processes the request on the server and provides a formatted Excel file containing a summary sheet for all workers and individual detailed sheets for each worker's task completions [cite:source4, source5].
- **Scenario: Historical Wage Audit**
    - **User Intent:** A manager needs to verify why a worker's pay was lower than expected for a specific week three months ago.
    - **Desired Experience:** The manager enters the specific worker's ID and the historical date range. The system reconstructs the earnings based on the specific rates active at that time and provides an itemized list of every completed task, including Order IDs and timestamps [cite:source6, source7].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must support server-side generation of `.xlsx` files to handle large volumes of data without impacting client-side performance [cite:source1].
- **Requirement 2:** Users must be able to filter exports by specific date ranges (start and end dates) and by worker teams (e.g., Tailors vs. Cutting).
- **Requirement 3:** Reports must include granular transaction data, mapping every task completion to its corresponding Order ID, task type, and applied rate [cite:source5, source6].
- **Requirement 4:** The export must calculate earnings dynamically based on the role-based rates stored in the system at the time of completion [cite:source4].
- **Requirement 5:** The output file must be "neatly" formatted with professional headers, data types (currency, dates), and summary totals for immediate use in accounting software [cite:source6].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Performance:** Report generation must not lock database tables or significantly degrade API response times for active production workers.
- **Scalability:** The solution must be capable of processing at least 12 months of historical data for a single worker without timing out.
- **Privacy:** Wage data exports must be restricted to users with 'Administrator' or 'Owner' permissions; standard managers should not have access to full payroll files.
- **Scope:** This feature provides the data for payroll; it does not include an interface for making actual payments or integrating with bank APIs.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Admin can trigger a batch export for a team of workers for a custom date range.
- [ ] The generated Excel file contains a summary tab with total earnings per worker.
- [ ] The Excel file contains itemized logs showing every order-item completion that contributed to the total [cite:source7].
- [ ] Calculations in the export match the "Source of Truth" dynamic joins used in the web dashboard [cite:source4, source6].
- [ ] Files are delivered via a downloadable link or direct stream once server processing is complete.
- [ ] The system correctly handles workers with multiple roles and differing wage rates [cite:source4].

# Neat Multi-Sheet Excel Report

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admins are currently forced to use screenshots or manual transcription from worker profile pages to process payroll because no structured export option exists [cite:source1]. Existing team-level reports lack the itemized detail required for individual worker compensation audits [cite:source3].
- **Business Goal:** Streamline administrative workflows by providing a "neat," formatted Excel export that serves as a definitive record for offline payroll processing.
- **Hypothesis:** By providing a multi-sheet Excel file that separates high-level earnings from granular task data, we will eliminate the need for manual data entry and reduce payroll-related support inquiries.
- **Success Metrics:**
    - 100% accuracy in wage calculations between the exported file and the system dashboard [cite:source5].
    - Adoption of the export tool by admins during the weekly payroll cycle.
    - Zero additional external library dependencies by leveraging existing tooling [cite:source2].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Payroll Reconciliation**
    - **User Intent:** An admin needs to pay a specific tailor for their weekly work.
    - **Desired Experience:** The admin navigates to the worker's profile and clicks a single "Export Report" button. They receive a professionally formatted Excel file. The first sheet shows them exactly how much to pay (Total Earnings), and the second sheet allows them to double-check specific high-value orders if there is a discrepancy [cite:source1][cite:source5].

- **Scenario: Worker Inquiry Resolution**
    - **User Intent:** A worker claims they were underpaid for a specific set of items completed yesterday.
    - **Desired Experience:** The admin opens the worker's profile, exports the report, and filters the "Details" sheet by date. They can clearly see every item the worker completed, the role rate applied (e.g., 180 for tailoring), and the final calculated wage for each item to explain the total to the worker [cite:source4][cite:source6].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must generate a formatted Excel file (.xlsx) directly from the worker profile page [cite:source1][cite:source2].
- **Requirement 2:** The export must contain a "Summary" sheet featuring aggregate metrics: Worker Name, Total Earnings for the period, Total Items Completed, and Active Assignments [cite:source5].
- **Requirement 3:** The export must contain a "Details" sheet with a line-item log: Item ID, Order ID, Completion Timestamp, Role/Task Type, and Calculated Wage [cite:source6].
- **Requirement 4:** Wages in the report must be calculated using the standardized system rates (e.g., 180 for Tailors and 140 for Cutting) to ensure consistency with backend logic [cite:source4].
- **Requirement 5:** The export should automatically include data from the last 30 days of activity by default [cite:source5].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Library Usage:** The solution must use the existing `xlsx` library already present in the project environment; no alternative export libraries should be introduced [cite:source2].
- **Data Consistency:** The exported totals must match the dynamic totals displayed on the worker profile UI at the time of export [cite:source5].
- **Scope:** This feature is limited to individual worker profile exports; aggregate team-wide batch reporting is outside the scope of this specific requirement.
- **Performance:** File generation must occur in the browser without requiring a dedicated background job or long-running server process.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The export button is visible and functional on the Worker Profile page.
- [ ] The generated file is a valid .xlsx file with at least two named sheets ("Summary" and "Details") [cite:source1].
- [ ] The Summary sheet correctly calculates the sum of all earnings listed in the Details sheet.
- [ ] The Details sheet includes every item completed by the worker within the target date range [cite:source6].
- [ ] Role-based rates (180/140) are correctly applied to individual items based on the worker's assigned task type [cite:source4].
- [ ] The file name includes the worker's name and the current date for easy filing (e.g., `WorkerName_Payroll_2023-10-27.xlsx`).

# Quick Profile CSV Export

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admins currently lack a way to export individual worker earnings and task history from the profile page, forcing them to use screenshots or manual data entry for payroll [cite:source3].
- **Business Goal:** Streamline the administrative overhead of payroll processing by providing a portable data format for individual worker performance.
- **Hypothesis:** Adding a client-side CSV export button will reduce the time admins spend on weekly worker reconciliation by allowing them to import data directly into accounting software.
- **Success Metrics:**
    - 100% of workers with active completion history have an accessible export action.
    - Zero reported errors regarding data mismatch between the UI and the exported CSV.
    - Positive qualitative feedback from admins regarding the speed of payroll preparation.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Weekly Payroll Verification**
    - **User Intent:** An administrator needs to verify the weekly payout for a specific tailor against their physical ledger.
    - **Desired Experience:** The admin navigates to the worker's profile, sees the calculated weekly earnings, and clicks "Download CSV." They immediately receive a file containing the breakdown of completed items and daily earnings totals which they can cross-reference in Excel without re-typing figures [cite:source1].
- **Scenario: Worker Performance Review**
    - **User Intent:** A manager wants to share a list of recently completed tasks with a worker to discuss productivity rates.
    - **Desired Experience:** The manager exports the worker's history from the profile page. The resulting file provides a clear list of orders and completion dates, making it easy to discuss specific assignments in an offline meeting.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must provide a prominent "Download CSV" button on the individual worker profile view [cite:source4].
- **Requirement 2:** The export must include summary metrics currently visible on the page, including daily, weekly, and monthly earnings [cite:source1].
- **Requirement 3:** The export must include a granular list of completed items, featuring the order reference, stage completed, and completion date [cite:source1].
- **Requirement 4:** Data generation must occur immediately upon clicking without requiring a page reload or backend request [cite:source2].
- **Requirement 5:** The CSV file naming convention should include the worker's name and the current date for easy filing (e.g., `WorkerName_Earnings_2023-10-27.csv`).

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Scope Limitation:** This feature is restricted to the data currently loaded in the worker profile view; it does not support custom historical date ranges (reserved for more complex reporting tiers).
- **Format Restriction:** The export will be provided in simple CSV format only; multi-sheet Excel formatting or advanced styling is out of scope for this lightweight solution.
- **Data Privacy:** Exports must only contain performance and wage data; sensitive worker PII (Personal Identifiable Information) such as home addresses or banking details must not be included.
- **UX Consistency:** The export action must follow the existing pattern used for team-level productivity exports to ensure user familiarity [cite:source4].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The "Download CSV" button is clearly visible on the worker profile page.
- [ ] The exported file opens correctly in common spreadsheet software (Excel, Google Sheets, Numbers).
- [ ] The CSV includes a header row accurately labeling all columns (e.g., Date, Order ID, Stage, Rate, Earnings).
- [ ] Total earnings figures in the CSV match the totals displayed in the UI for the same period [cite:source1].
- [ ] Clicking the button does not cause any flickering or layout shifts in the profile view.

# Real-time Wage Ledger

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current wage dashboard suffers from linear performance degradation because it calculates earnings by scanning all historical order data in-memory every time a user views their profile [cite:source1]. As order volume grows, this O(N) scanning approach creates unacceptable lag [cite:source2].
- **Business Goal:** Eliminate dashboard latency and reduce server-side compute costs by moving wage aggregation from the application layer to a persistent database ledger.
- **Hypothesis:** By pre-calculating earnings at the moment work is recorded, we can transform expensive aggregation tasks into simple O(1) database lookups, ensuring the dashboard remains responsive regardless of historical data size.
- **Success Metrics:**
    - Dashboard load times for worker profiles consistently under 200ms.
    - Zero "All Time" filter timeouts or browser hangs for long-tenured workers.
    - 100% data parity between the pre-calculated ledger and the raw order timeline.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-time Earnings Verification**
    - **User Intent:** A tailor wants to verify they were credited correctly for finishing a garment immediately after submitting the work.
    - **Desired Experience:** Upon marking a stage as "Completed," the worker navigates to their dashboard and sees their "Today's Earnings" updated instantly. There is no loading spinner or delay while the system recalculates their entire history; the new total is reflected immediately because the ledger updated in the background [cite:source2].
- **Scenario: Multi-Year Performance Review**
    - **User Intent:** An admin needs to view a worker's total lifetime earnings for a performance review.
    - **Desired Experience:** The admin selects the "All" time range. Despite the worker having thousands of historical entries, the data appears instantly. The system fetches the pre-calculated sum from the ledger rather than unnesting and scanning years of JSONB timelines [cite:source1, source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must maintain a persistent ledger table that stores aggregated earnings by worker ID and date.
- **Requirement 2:** Earnings must be incrementally updated the moment an item's status changes to 'completed' [cite:source2].
- **Requirement 3:** The ledger must automatically apply the correct piece-rate by looking up the composite role and product type association [cite:source3].
- **Requirement 4:** The system must support a "Reconciliation" mode where the ledger can be rebuilt from raw order data if rates are retroactively changed [cite:source4].
- **Requirement 5:** Dashboard queries must fetch data exclusively from the ledger for time-series displays, avoiding the order-item tables entirely during standard viewing.

---

## 4. Constraints & Guardrails
- **Data Integrity:** Ledger updates must be atomic; an earnings update must either succeed or fail entirely alongside the order status change.
- **Temporal Bounds:** While the ledger allows for fast O(1) lookups, the default UI view should still respect a rolling window (e.g., 2 months) to limit the payload size transferred to the client.
- **Storage Overhead:** The solution adds a new database table; however, the storage cost of a summary table is significantly lower than the compute cost of repetitive full-table scans [cite:source5].
- **Backward Compatibility:** Historical data existing before the ledger's creation must be migrated (backfilled) to ensure "All Time" totals are accurate.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard loads in under 200ms for a test worker account with 20,000+ historical order items.
- [ ] Completing a stage in the mobile app triggers an immediate increment in the ledger summary.
- [ ] The ledger correctly calculates earnings for complex items using the composite role-product rate engine [cite:source3].
- [ ] Admins can run a reconciliation script that validates ledger totals against raw JSONB timelines and identifies any discrepancies [cite:source5].
- [ ] The frontend "All" filter no longer causes a linear increase in network payload size or processing time.

# SQL Aggregation Engine

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The wages dashboard calculates earnings by scanning all historical records in memory, leading to linear performance degradation (O(N)) and browser lag as order volume grows [cite:source1][cite:source4].
- **Business Goal:** Maintain a high-performance administrative experience by decoupling dashboard speed from the total size of the historical database.
- **Hypothesis:** Moving wage computation to the database layer and enforcing a default time window will ensure dashboard load times remain constant, even for workers with years of history [cite:source2][cite:source3].
- **Success Metrics:**
    - Dashboard load times for worker profiles remain under 2 seconds regardless of total historical volume.
    - Significant reduction in browser memory overhead and CPU usage during wage review.
    - Zero reports of "browser unresponsive" errors when opening worker wage summaries.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Routine Performance Review**
    - **User Intent:** A manager needs to check a worker's earnings for the current month.
    - **Desired Experience:** Upon opening the profile, the dashboard displays current earnings immediately. The system defaults to a 2-month rolling window, so the manager doesn't wait for years of irrelevant data to load [cite:source3]. The calculations are done instantly by the server, providing a fluid experience.
- **Scenario: Historical Audit**
    - **User Intent:** An auditor needs to verify earnings for a specific quarter from the previous year.
    - **Desired Experience:** The auditor selects a specific date range. Instead of downloading every order from that period to calculate a total, the system sends a request to the database, which returns only the aggregated sum [cite:source2]. This prevents the UI from freezing or crashing during large-scale lookups [cite:source1].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must default all wage views and dashboard summaries to a 2-month rolling window unless a custom range is explicitly selected [cite:source3].
- **Requirement 2:** Total earnings must be calculated on the server using database-level aggregation rather than iterating through records in the application [cite:source2][cite:source4].
- **Requirement 3:** The aggregation logic must correctly map worker roles (e.g., 'tailor') to their corresponding work categories (e.g., 'stitching') to apply the correct piece rates [cite:source5].
- **Requirement 4:** The engine must support the application of both global rates and custom rates defined for specific item categories [cite:source5].
- **Requirement 5:** Date-based filtering must be applied before any aggregation occurs to minimize the computational surface area.

---

## 4. Constraints & Guardrails
- **Calculation Accuracy:** The new database-level calculation must produce results identical to the current legacy in-memory calculation [cite:source4].
- **Rate Logic Persistence:** Complex mappings for composite keys (role + product type) must be maintained [cite:source5].
- **No Pre-calculation:** This solution focuses on on-demand calculation (PostgreSQL RPC); it does not include maintaining a persistent ledger or summary table (which is reserved for higher-tier options).
- **Interface Stability:** Changes to the backend aggregation should not require a redesign of the frontend dashboard UI components.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard defaults to a "Last 60 Days" view upon initial load [cite:source3].
- [ ] Navigating to a worker profile with over 10,000 historical order entries does not cause the browser to hang [cite:source1].
- [ ] Wage totals calculated via the new SQL engine match legacy manual calculations for a sample of 50 varied worker profiles [cite:source4].
- [ ] The system correctly applies custom piece rates when they exist, falling back to global rates otherwise [cite:source5].
- [ ] Selecting "Custom Range" triggers a server-side aggregation for that specific window rather than a full history fetch.

# Optimized Client-Side Wage Fetching

## 1. Context & Objectives

- **Problem Statement:** The wages dashboard and worker profiles experience significant lag because the system performs an in-memory scan of the entire historical order dataset to calculate earnings [cite:source2, source3]. As order volume grows, this O(N) processing causes linear performance degradation [cite:source3].
- **Business Goal:** Restore dashboard responsiveness and ensure worker earning profiles load quickly regardless of the business's age or total historical order volume.
- **Hypothesis:** By enforcing a 2-month default rolling window and filtering data at the database query level, we can reduce the input size (N) for calculations by over 80% for most users, leading to near-instantaneous load times [cite:source1].
- **Success Metrics:**
    - Dashboard load time reduced to under 2 seconds for average worker profiles.
    - 90% of user sessions utilize the default 2-month window without needing manual expansion.
    - Elimination of browser "Page Unresponsive" errors during wage calculations.

---

## 2. User Scenarios

- **Scenario: Daily Earnings Review**
    - **User Intent:** A manager wants to check the earnings of their tailors for the current pay period.
    - **Desired Experience:** Upon opening the dashboard, the data loads immediately because the system only fetches and processes orders from the last 60 days by default [cite:source1]. The manager sees current productivity without waiting for years of historical data to be parsed [cite:source3].

- **Scenario: Historical Audit**
    - **User Intent:** A manager needs to verify earnings for a worker from six months ago for a specific query.
    - **Desired Experience:** The manager notices the default view is for the last 2 months. They use a date-range selector to expand the window to the specific historical month. While this specific request takes slightly longer than the default view, it remains faster than the previous global scan because it is still bounded to a specific month rather than "All Time."

---

## 3. Functional Requirements

- **Requirement 1:** The system must default all wage and worker profile views to a rolling 2-month window (60 days) [cite:source1].
- **Requirement 2:** The backend data retrieval must be updated to accept and respect date-range parameters, returning only the orders completed within that window [cite:source1].
- **Requirement 3:** The wage calculation logic must remain identical to the existing piece-rate engine but operate only on the reduced data subset provided by the backend [cite:source2].
- **Requirement 4:** The user interface must include a visible date-range preset (e.g., "Last 60 Days") to inform the user of the current temporal filter [cite:source1].
- **Requirement 5:** Users must be able to override the default window to select specific historical start and end dates.

---

## 4. Constraints & Guardrails

- **Compute Location:** Wage calculations must remain in the application layer for this version to minimize architectural complexity; performance gains will be achieved through data volume reduction (N reduction) rather than algorithmic changes [cite:source1].
- **Persistence:** No new database tables or pre-calculated ledgers are to be created for this option; all calculations remain on-demand.
- **UI Consistency:** The date-range selector must be consistent across the main wages dashboard and individual worker profiles.
- **Data Integrity:** The temporal filter must be applied to the "completion date" of items to ensure earned wages are not accidentally excluded from the active window [cite:source2].

---

## 5. Acceptance Criteria

- [ ] The default state of the wages page loads exactly 60 days of data on initial navigation [cite:source1].
- [ ] The network payload size for the wages dashboard is significantly smaller than the "All Time" historical fetch [cite:source3].
- [ ] Changing the date range in the UI triggers a new backend request with the updated filters.
- [ ] Calculation accuracy is verified to match the previous system's totals when the same date ranges are compared.
- [ ] The "All" filter is removed or discouraged via a warning if the user attempts to fetch more than 12 months of data at once.

# Comprehensive Backend & Architecture Overhaul

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users experience significant delays and visual disruption when navigating between dashboard views and order details, caused by inefficient database queries, unoptimized navigation patterns, and a fragmented caching strategy [cite:source1, source5].
- **Business Goal:** Improve operational efficiency for admin staff by creating a seamless, high-performance interface that reduces wait times and minimizes cognitive load during task switching.
- **Hypothesis:** By refactoring the data access layer to be surgical rather than monolithic and implementing a shared layout architecture, we will eliminate UI flickering and provide near-instantaneous page transitions.
- **Success Metrics:**
    - 0% occurrences of sidebar/header remounting during internal dashboard navigation.
    - Average time-to-interact for order detail pages reduced by >40%.
    - 100% of dashboard pages utilize the unified caching infrastructure.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Rapid Order Triage**
    - **User Intent:** An administrator needs to review five recent orders in quick succession to verify shipping details.
    - **Desired Experience:** The user clicks an order, views the details instantly thanks to pre-optimized fetching, and hits the 'Back' button to return to the dashboard without the list or sidebar reloading [cite:source4, source5]. The transition is fluid, with no full-page loading spinners.
- **Scenario: Cross-Sectional Worker Analysis**
    - **User Intent:** A manager is reviewing wages and needs to jump between worker profiles and the main dashboard frequently.
    - **Desired Experience:** Navigation between these distinct views preserves the application context (the sidebar remains fixed). Data for each profile loads in the background while the UI remains interactive, utilizing previously cached worker data to prevent blank screens [cite:source6, source7].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must utilize a shared layout architecture for all dashboard-related views to ensure consistent UI components (like navigation bars) do not re-render during page transitions [cite:source5].
- **Requirement 2:** Data fetching logic must be restricted to requested fields only, specifically excluding large metadata or 'raw' payloads unless explicitly required by the current view [cite:source2].
- **Requirement 3:** Internal backend processes must execute independent data requests (e.g., order details vs. timeline events) in parallel rather than sequentially [cite:source1, source3].
- **Requirement 4:** Implement a standardized 'stale-while-revalidate' caching mechanism that is shared across all admin modules to ensure consistent data freshness and loading behavior [cite:source7].
- **Requirement 5:** Navigation components must prioritize standard browser history patterns to enable instant 'back/forward' movement without triggering fresh network requests [cite:source4].
- **Requirement 6:** The interface must suppress global loading shells if valid cached data is available, only showing non-disruptive progress indicators for background updates [cite:source6].

---

## 4. Constraints & Guardrails
- **Data Consistency:** Caching must include a robust invalidation strategy to ensure users never view critically outdated order statuses.
- **Deep Linking:** Architectural changes must not break the ability for users to share or bookmark direct links to specific orders or worker profiles.
- **Fallthrough Logic:** In cases where local data is missing, the system must handle external provider timeouts gracefully without blocking the entire UI [cite:source1].
- **Exclusion:** This overhaul focuses on performance and architecture; it does not include a redesign of the visual styling or branding.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Navigating from the dashboard to any sub-page (Order, Worker, Product) keeps the sidebar and header static without any flicker.
- [ ] Order detail queries no longer fetch large JSON blobs unless the 'Raw Data' view is active.
- [ ] The dashboard 'Back' button supports browser back-forward caching, resulting in instant navigation.
- [ ] The 12-second timeout for missing data is mitigated via parallel background tasks that do not block initial page rendering.
- [ ] Replicated local storage utilities are removed and replaced with a single, unified caching hook used across all three main dashboard sub-directories.
- [ ] Page-load loading states are only visible on the first-ever visit to a page, not on subsequent navigations within the same session if data exists.

# Structural Navigation & Performance Foundation

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users experience significant friction when navigating the dashboard due to full-page UI refreshes, sequential data waterfalls that slow down page loads, and redundant loading spinners that appear even when data is cached [cite:source1, source2, source3].
- **Business Goal:** Improve operational efficiency for admin staff by providing a fluid, "app-like" experience where navigation is near-instant and data-heavy pages load without blocking UI interactions.
- **Hypothesis:** By implementing a shared layout shell and parallelizing backend data requests, we will eliminate UI flickering and reduce perceived latency by at least 40% [cite:source1, source2].
- **Success Metrics:**
    - Zero full-page UI remounts when navigating between dashboard sub-pages.
    - 100% elimination of "loading-over-cache" flickers when returning to previously viewed orders.
    - Reduction in P95 data retrieval time for order details by parallelizing internal queries.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Order Review**
    - **User Intent:** An admin needs to quickly check three different orders in sequence to verify shipping details.
    - **Desired Experience:** As the user clicks from the list to an order, the sidebar and header remain static while only the content area updates. When they hit "Back," the dashboard list is immediately visible without a loading spinner because the browser's native cache is preserved [cite:source1, source5].
- **Scenario: Managing Worker Assignments**
    - **User Intent:** A manager is navigating between the wages dashboard and individual worker profiles.
    - **Desired Experience:** Instead of a full-page white flash and a 12-second hang for external data, the system fetches internal database records in parallel, showing the core profile immediately while external Shopify previews load in the background without blocking the UI [cite:source4, source6].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The dashboard must utilize a persistent layout shell that hosts the sidebar and header, ensuring they do not re-render during navigation [cite:source1].
- **Requirement 2:** Data retrieval for complex entities (e.g., Orders) must execute sub-queries (items, timeline, details) simultaneously to minimize wait time [cite:source2].
- **Requirement 3:** Navigation between views must support soft-navigation and the browser's back-forward cache (bfcache) to enable instant page returns [cite:source5].
- **Requirement 4:** The UI must display existing cached data immediately upon navigation, only showing background refresh indicators rather than a full-page loading state [cite:source3].
- **Requirement 5:** External data timeouts (e.g., third-party previews) must not block the display of locally available primary data [cite:source4].

---

## 4. Constraints & Guardrails
- **Architecture Scope:** This solution focuses on routing and fetch parallelization; it does not include a full redesign of the database schema or a migration to a new caching library (which are reserved for a full overhaul).
- **State Persistence:** Sidebar scroll position and active tab states must be maintained during navigation between sub-pages.
- **Network Impact:** While backend calls are parallelized, we must ensure we do not exceed database connection pool limits during high-concurrency periods.
- **Fallback UX:** If parallel data fetching fails for a sub-component (e.g., the timeline), the primary data (e.g., order details) must still be rendered.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Navigation between `/dashboard` and `/dashboard/orders/[id]` does not cause the sidebar to flash or reset its scroll position [cite:source1].
- [ ] When navigating to a recently viewed order, the data from the local cache is visible before any "loading" indicator appears [cite:source3, source8].
- [ ] Sequential waterfalls in the order retrieval process are replaced by concurrent requests, reducing total API response time [cite:source2].
- [ ] The "Back" button in the browser or on the page restores the previous view instantly without triggering a fresh network request for the list view [cite:source5].
- [ ] Loading a page with missing external metadata (e.g., Shopify previews) no longer hangs the entire page for 10+ seconds [cite:source4].

# Tactical Latency & UX Patch

## 1. Context & Objectives

- **Problem Statement:** Admin users experience significant delays (up to 12+ seconds) when viewing order details and face jarring UI flickers and slow "Back" button performance due to inefficient API sequencing and non-standard navigation patterns.
- **Business Goal:** Improve operational efficiency for admin staff by making order management and worker navigation feel instantaneous and reliable.
- **Hypothesis:** By parallelizing backend data retrieval and correcting navigation hooks, we can eliminate the most visible performance bottlenecks without a full architectural refactor.
- **Success Metrics:**
    - API response time for order details reduced by at least 30% through parallelization.
    - Eliminate the 12-second "stall" for orders not yet synced from Shopify.
    - 0% occurrence of full-page loading spinners when valid cached data exists in local storage.

---

## 2. User Scenarios

- **Scenario: Rapid Order Review**
    - **User Intent:** An admin needs to quickly check the timeline and item list of a specific order to resolve a customer query.
    - **Desired Experience:** Upon clicking the order, the UI displays the item list and timeline concurrently rather than waiting for each piece of data to load one after the other [cite:source1]. The data appears quickly enough that the user doesn't lose focus.

- **Scenario: Seamless Dashboard Navigation**
    - **User Intent:** An admin navigates from the Wages dashboard to a worker's profile and then attempts to return to the dashboard using the browser's back button.
    - **Desired Experience:** The dashboard should reappear instantly without a full reload or a "loading shell" flash, as the system should utilize the browser's back-forward cache (bfcache) rather than forcing a route replacement [cite:source3].

- **Scenario: Re-visiting Recent Data**
    - **User Intent:** A user clicks back into an order they viewed 30 seconds ago.
    - **Desired Experience:** The page displays the previous version of the order data immediately from local storage [cite:source5]. No "loading spinner" appears unless the system specifically identifies that a background refresh is required, preventing the jarring UI flicker currently observed [cite:source4].

---

## 3. Functional Requirements

- **Requirement 1: Concurrent Backend Fetching.** The system must retrieve order headers, line items, and timeline events simultaneously rather than in sequence to reduce total latency [cite:source1].
- **Requirement 2: Short-Circuit Shopify Timeouts.** The excessive 12-second timeout for external preview fetches must be significantly reduced or moved to a non-blocking background process [cite:source2].
- **Requirement 3: Standard Link Navigation.** Sidebar and back-button interactions must use standard navigation components that preserve browser history rather than replacing the current entry [cite:source3].
- **Requirement 4: Cache-First Loading Logic.** Pages utilizing local storage must check for existing data before triggering a global loading state to prevent unnecessary UI flickering [cite:source4][cite:source5].

---

## 4. Constraints & Guardrails

- **Tactical Scope:** This solution must not alter the underlying dashboard architecture (e.g., no migration to shared `layout.tsx` files), which is reserved for larger structural refactors.
- **Data Integrity:** Fetching data in parallel must not bypass existing permission checks or database security rules.
- **No Database Schema Changes:** This patch must work within the current database structure, including the existing use of large JSONB columns.
- **Preserve Caching Logic:** The existing `sessionStorage` utility functions should be maintained but utilized more intelligently to manage UI states [cite:source5].

---

## 5. Acceptance Criteria

- [ ] The order details API route executes all sub-queries (items, timeline, details) in parallel [cite:source1].
- [ ] Navigating back from an order or worker profile to the dashboard results in an instant browser history transition without a full page remount [cite:source3].
- [ ] The "loading" spinner on the order page is suppressed if valid data for that order ID is found in `sessionStorage` [cite:source4][cite:source5].
- [ ] Requests for non-existent orders return a "not found" state in under 3 seconds, regardless of Shopify's external response time [cite:source2].
- [ ] All existing sidebar navigation remains functional but no longer uses `router.replace` for standard view transitions [cite:source3].

# Event-Driven Sync & Control

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current synchronization process relies on fetching 10 years of historical data to detect changes, frequently exceeding 12-second timeouts [cite:source4, source5]. This reliance exists because webhooks do not update the manufacturing workflow [cite:source1] and admins lack local controls to manage order status [cite:source2].
- **Business Goal:** Reduce operational latency and system overhead by transitioning from "polling for discovery" to an event-reactive model with active administrative oversight.
- **Hypothesis:** By implementing direct webhook propagation and bi-directional UI controls, the system can eliminate broad historical lookbacks, significantly reducing server load and improving data accuracy.
- **Success Metrics:**
    - 100% reduction in sync timeouts during routine operations.
    - Average time from Shopify cancellation to internal status update reduced to <5 seconds.
    - 0% of local manual cancellations overwritten by background sync processes.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-Time Order Cancellation**
    - **User Intent:** An admin sees a customer has canceled an order on Shopify and needs to halt manufacturing immediately.
    - **Desired Experience:** Instead of waiting for a manual or scheduled polling cycle that may take minutes or time out [cite:source5], the Shopify webhook automatically triggers an update to the manufacturing table [cite:source1]. The order status changes to "Canceled" in the internal dashboard within seconds, preventing wasted material.

- **Scenario: Direct Dashboard Management**
    - **User Intent:** An admin identifies a production issue and needs to cancel an order directly from the internal dashboard.
    - **Desired Experience:** The admin clicks a "Cancel Order" button next to the order [cite:source2]. The system prompts for confirmation, updates the internal status, and immediately sends a command to Shopify to sync the cancellation status back to the source of truth [cite:source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must propagate incoming Shopify webhooks directly to manufacturing-specific data tables, bypassing the need for a full synchronization cycle to reflect status changes [cite:source1].
- **Requirement 2:** Implement a "Cancel Order" action within the order detail and list views [cite:source2].
- **Requirement 3:** Establish bi-directional synchronization that allows internal status changes (like cancellations) to be pushed back to the Shopify API [cite:source3].
- **Requirement 4:** Transition primary data fetching from a historical time-window (10-year lookback) to a delta-based approach using the last successful sync timestamp [cite:source4, source6].
- **Requirement 5:** Implement optimistic UI updates for manual actions, ensuring the interface reflects the user's change immediately while the back-sync to Shopify completes.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Integrity:** Manual internal status changes must be protected from being overwritten by subsequent Shopify syncs unless the Shopify status has also changed [cite:source4].
- **API Limits:** Bi-directional sync back to Shopify must adhere to Shopify GraphQL rate limits to prevent service throttling.
- **Conflict Resolution:** If a change occurs in both Shopify and the internal dashboard simultaneously, the Shopify state remains the authoritative source of truth.
- **Scope Limitation:** This feature focuses on Order status (Cancellations/Updates); inventory level synchronization is out of scope for this phase.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Webhook events for order cancellation update the manufacturing table without requiring a manual refresh.
- [ ] A "Cancel" button is visible and functional for active orders in the admin dashboard.
- [ ] Performing a cancellation in the dashboard successfully updates the corresponding order status in the Shopify admin panel.
- [ ] Historical sync requests no longer default to a 10-year window, utilizing a dynamic timestamp instead.
- [ ] The 12-second timeout error is no longer encountered during standard background synchronization.
- [ ] Admin users receive a clear success/failure notification when performing a manual sync-back action.

# Dynamic Delta Sync Engine

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current order sync process is forced to scan 10 years of historical data to identify changes [cite:source1]. This volume of data frequently exceeds the 12-second processing limit, causing sync failures and data delays [cite:source2].
- **Business Goal:** Ensure the manufacturing dashboard reflects the latest Shopify order states (cancellations, edits, status changes) with near-zero latency.
- **Hypothesis:** Moving from a time-window approach to a change-tracking (delta) approach will reduce the data payload per sync by >95%, eliminating timeouts.
- **Success Metrics:**
    - 0% occurrence of 12-second sync timeouts during normal operations.
    - Average sync completion time reduced to < 2 seconds.
    - 100% accuracy in capturing Shopify order cancellations within one polling cycle.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Background Update**
    - **User Intent:** An administrator is managing the production queue and needs to see if any orders were recently canceled in Shopify.
    - **Desired Experience:** The system performs a "delta check" every minute. Because it only asks Shopify for orders modified in the last 60 seconds [cite:source4], the update is instantaneous. The admin sees a cancellation badge immediately without ever seeing a "Syncing..." spinner or a timeout error.

- **Scenario: Recovery After Downtime**
    - **User Intent:** After a weekend of high sales volume, the admin opens the dashboard on Monday morning.
    - **Desired Experience:** The system identifies the last successful sync timestamp stored in the application state [cite:source3]. It automatically requests only the orders modified since that specific time. Even with two days of data, the payload is manageable and the manufacturing tables are normalized and ready within seconds [cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must record and persist the timestamp of the last successful Shopify synchronization.
- **Requirement 2:** Order synchronization must transition from using "Creation Date" filters to "Last Modified" filters when querying external data.
- **Requirement 3:** The system must automatically calculate the required delta window based on the current time and the last successful sync record.
- **Requirement 4:** A manual "Force Full Resync" option must be provided to allow users to override the delta logic in case of data discrepancies.
- **Requirement 5:** The system must handle "large deltas" (e.g., after long periods of inactivity) by paginating results rather than extending the timeout window.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Integrity:** The delta sync must never overwrite internal manufacturing notes or custom states not present in Shopify.
- **API Limits:** The polling frequency must remain within Shopify's GraphQL rate limits.
- **Scope Limitation:** This solution optimizes the *pulling* of data; it does not implement *pushing* actions (like manual cancellation buttons) back to Shopify [cite:source5].
- **Performance:** Any individual delta request must complete within a 5-second window to provide a buffer against the hard 12-second system limit [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The hardcoded 10-year lookback filter is removed from the synchronization logic.
- [ ] The system successfully stores and retrieves a 'last_sync' timestamp from the internal state table.
- [ ] A Shopify order modified 1 minute ago is successfully captured in a delta sync cycle.
- [ ] The dashboard remains responsive and does not trigger timeout warnings during a sync operation.
- [ ] The manual "Force Resync" button successfully triggers a full historical scan if selected by the user.

# Adaptive Polling Corrective

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current Shopify sync process ignores the 90-day administrative window and forces a 10-year lookback [cite:source1], resulting in massive data payloads that frequently exceed the 12-second timeout limit [cite:source2].
- **Business Goal:** Restore system reliability and responsiveness for order management by ensuring the sync process operates within defined performance parameters.
- **Hypothesis:** By correcting the hardcoded lookback logic to respect the 90-day window, the reduced data volume will allow syncs to complete reliably within the 12-second window, improving dashboard performance.
- **Success Metrics:**
    - Zero occurrences of the 12-second timeout during standard background syncs [cite:source2].
    - Sync payload size reduced by >90% for long-standing Shopify stores.
    - 100% alignment between the requested sync window in the admin and the actual data fetched.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Routine Order Monitoring**
    - **User Intent:** An administrator opens the dashboard to check recent order arrivals and status updates.
    - **Desired Experience:** The dashboard should refresh status data quickly. The background sync process should complete silently and successfully without triggering "slow mode" or timeout warnings that currently plague the interface [cite:source2].
- **Scenario: External Cancellation Tracking**
    - **User Intent:** The user relies on the system to detect when an order has been cancelled in Shopify, as there are no manual 'Cancel' buttons in the local UI [cite:source3].
    - **Desired Experience:** The system should successfully find and reflect the cancellation within the 90-day lookback window. The sync should be efficient enough that it doesn't block the user's ability to continue managing manufacturing states for other orders [cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must use the configured administrative sync window (default 90 days) as the primary filter for all standard order fetch requests.
- **Requirement 2:** The backend must explicitly remove any hardcoded overrides that force a lookback period greater than the requested window [cite:source1].
- **Requirement 3:** The synchronization logic must continue to map Shopify status fields (e.g., cancellations) to the local database to ensure data parity for recent orders [cite:source4].
- **Requirement 4:** For manual 'forced syncs', the system must still allow for an extended timeout (up to 60 seconds) while maintaining the 90-day window to handle large batches of recent data [cite:source2].

---

## 5. Constraints & Guardrails
- **Polling Architecture:** This solution must work within the existing manual polling/read-only architecture and should not introduce new bi-directional sync or webhook dependencies [cite:source3].
- **Data Integrity:** The fix must not alter the mapping logic that ensures Shopify remains the source of truth for order statuses [cite:source4].
- **No UI Changes:** This is a logic-only correction; no changes should be made to the dashboard layout or existing 'Confirm Order' buttons [cite:source5].
- **Scope Exclusion:** Transitioning to a delta-sync model based on specific timestamps or implementing event-driven webhooks is out of scope for this small-sized corrective.

---

## 6. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The sync request sent to the external data service correctly reflects the window (e.g., 90 days) defined in the system settings.
- [ ] Standard background syncs no longer trigger the 12,000ms AbortController timeout [cite:source2].
- [ ] Orders older than 90 days are excluded from the sync payload unless a specific manual override is used.
- [ ] Status updates (like 'cancelled' or 'archived') for orders within the 90-day window continue to propagate correctly from the external source [cite:source4].
- [ ] No regressions are introduced to the manufacturing state management ('Confirm Order' flow) [cite:source5].

# Verified Production Guard

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Manufacturing workers are currently able to scan and progress garments through production stages even after the parent order has been cancelled or deleted [cite:source1, source2]. This occurs because current validation logic is decentralized and ignores order-level status, relying on potentially stale local data [cite:source2].
- **Business Goal:** Minimize material and labor waste by ensuring 100% accuracy in production eligibility at the point of action.
- **Hypothesis:** By implementing a centralized validation utility combined with a mandatory real-time API check, we can block all invalid production activity even when the mobile client is out of sync with the backend [cite:source6].
- **Success Metrics:**
    - 0% production stage updates recorded for orders with a 'cancelled' status [cite:source4].
    - 100% of scanning attempts for items belonging to purged orders are successfully blocked.
    - 100% of manual 'Work' actions on the Item Detail screen are disabled for invalid orders [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Scanning a Stale Local Item**
    - **User Intent:** A worker scans a garment tag to start the 'Stitching' stage [cite:source5].
    - **Desired Experience:** Even if the mobile app hasn't synced in hours and thinks the order is active, the system performs a quick background check. If the backend reports the order was cancelled 10 minutes ago, the scan is rejected immediately with a clear explanation, preventing the worker from starting work [cite:source6].

- **Scenario: Attempting Manual Progression on Cancelled Item**
    - **User Intent:** A worker opens a specific item's detail page to manually move it to 'Quality Control' [cite:source3].
    - **Desired Experience:** The system evaluates the parent order status using the centralized validation logic [cite:source7]. The 'Move to QC' button is disabled or hidden, and a status banner informs the worker that the order is no longer active [cite:source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must implement a centralized validation service to determine if an item is eligible for production based on its parent order status [cite:source7].
- **Requirement 2:** Every scanning event must trigger a mandatory remote verification check to the backend to confirm order validity [cite:source6].
- **Requirement 3:** The system must block the transition of any manufacturing item if the parent order status is anything other than 'confirmed' or 'inManufacturing' [cite:source4].
- **Requirement 4:** All manual action triggers (buttons, menus) on item detail screens must be dynamically disabled based on the order's validity [cite:source3].
- **Requirement 5:** The application must display a specific error notification when an action is blocked due to order cancellation (e.g., "Action Blocked: Order #123 has been cancelled").

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Performance:** The remote verification check during scanning should not add more than 300ms of latency to the scanning experience.
- **Offline Behavior:** If the remote check fails due to no connectivity, the system must fallback to local data but mark the action as "Pending Verification" or block it entirely if the local status is 'cancelled'.
- **Data Scope:** Verification checks should only focus on order status; full item re-syncs are out of scope for this specific guard.
- **User Access:** Blocking logic must apply to all worker roles regardless of permissions [cite:source1].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Scanning a garment from a cancelled order triggers an immediate 'Blocked' notification [cite:source2].
- [ ] The 'Start Work' or 'Complete Stage' buttons are non-functional for items belonging to cancelled orders [cite:source3].
- [ ] Validation logic correctly identifies all invalid order states (e.g., 'cancelled', 'deleted') [cite:source4].
- [ ] The remote verification check successfully overrides stale local data that shows an order as 'active' [cite:source6].
- [ ] Centralized validation utility is used by both the Scanner and Item Detail screens to ensure consistent behavior [cite:source7].
- [ ] Error messages clearly distinguish between an 'Item' issue and an 'Order' cancellation issue.

# Centralized Workflow Lockdown

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The mobile application currently allows workers to scan and manually progress garments through production stages even after the parent order has been cancelled, leading to significant material and labor waste [cite:source1, source2].
- **Business Goal:** Minimize "ghost production" waste by ensuring that manufacturing activity is strictly limited to active, valid orders.
- **Hypothesis:** By centralizing validation logic into a shared utility that checks local order status, we can consistently block invalid production actions across both scanning and manual interfaces without increasing network latency [cite:source5, source6].
- **Success Metrics:**
    - 100% of interaction attempts on cancelled items are successfully blocked in the mobile UI.
    - Zero reports of "Status Mismatch" errors from the backend resulting from mobile syncs.
    - No increase in scanning latency for workers in high-volume environments.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Preventative Scanning Guard**
    - **User Intent:** A floor worker attempts to scan a physical garment to start a production stage.
    - **Desired Experience:** If the order was cancelled by the customer, the app immediately alerts the worker with a clear "Order Cancelled" notification and does not add the item to their task queue. This prevents the worker from starting work that is no longer needed [cite:source1].
- **Scenario: Mid-Workflow Interruption**
    - **User Intent:** A worker has an item open in the detail view and attempts to manually tap "Complete Stage."
    - **Desired Experience:** If the order status updated to 'cancelled' during the worker's shift, the system blocks the manual transition. The worker receives an instruction to return the item to the supervisor, ensuring the workflow stops immediately even for items already in progress [cite:source2].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must implement a centralized validation utility to determine if a manufacturing item is "workable" based on its parent order status [cite:source6].
- **Requirement 2:** The scanner must intercept barcode events and block item acquisition if the local order status is 'cancelled' or 'deleted' [cite:source3, source4].
- **Requirement 3:** Manual action buttons (e.g., stage progression, assignment) must be disabled or hidden when an item belongs to a non-active order [cite:source2].
- **Requirement 4:** All validations must utilize the existing locally available data to ensure the lockdown works in offline or low-connectivity manufacturing environments [cite:source4].
- **Requirement 5:** Provide a high-visibility user alert (e.g., an error modal or snackbar) whenever an action is blocked due to order status.

---

## 4. Constraints & Guardrails
- **Data Consistency:** The solution must rely on the existing normalized data layer; adding new network requests during the scan-validation loop is out of scope to maintain performance [cite:source4].
- **Permitted Statuses:** The lockdown must NOT block items from orders in 'confirmed' or 'inManufacturing' statuses [cite:source3].
- **Offline Resilience:** Validation logic must function correctly even when the device is not actively connected to the internet, provided the local data was previously synced.
- **Exclusions:** This solution does not address the frequency of data syncs; it only ensures that if the local data says 'cancelled', the app enforces that state.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A shared validation utility is implemented and used by both the Scanner and Item Detail screens [cite:source5].
- [ ] Attempting to scan a barcode for an item with a 'cancelled' status triggers an error alert [cite:source1].
- [ ] Stage transition buttons in the Item Detail screen are non-functional for items from cancelled orders [cite:source2].
- [ ] All order-status checks are performed using local state, adding less than 50ms to the interaction loop [cite:source4].
- [ ] The user interface provides a specific message indicating the order is cancelled, rather than a generic error.

# Quick Scanner Guard for Cancelled Orders

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The mobile application allows workers to scan and process garments even when the parent order has been cancelled, leading to significant material waste and unnecessary labor [cite:source2].
- **Business Goal:** Reduce manufacturing overhead by ensuring that production effort is only expended on active, valid orders.
- **Hypothesis:** By injecting a status check at the primary scanning entry point, we can block the majority of erroneous production starts without requiring a full system redesign [cite:source1].
- **Success Metrics:**
    - 100% of scans for items from cancelled orders are blocked at the scanner interface.
    - No increase in scanning response time (latency) for workers.
    - Reduction in "ghost production" reports from the manufacturing floor.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Prevented Acquisition of Cancelled Item**
    - **User Intent:** A manufacturing worker scans a garment tag to begin their assigned stage (e.g., stitching).
    - **Desired Experience:** Upon scanning, the system identifies that the item's parent order is marked as 'cancelled' in the local database [cite:source3]. The app immediately stops the acquisition process and displays a clear message to the worker that this order is no longer active, preventing them from performing any work.

- **Scenario: Seamless Processing of Active Items**
    - **User Intent:** A worker scans a garment tag for an active, valid order.
    - **Desired Experience:** The scanner performs its validation check instantly using local data [cite:source3]. Since the order status is 'confirmed' or 'inManufacturing', the item is processed normally without the worker experiencing any lag or additional steps compared to the current workflow.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must intercept the barcode scanning event before any item state changes occur [cite:source1].
- **Requirement 2:** The system must evaluate the `orderStatus` property of the scanned item against a list of blocked states (specifically 'cancelled') [cite:source4].
- **Requirement 3:** The validation must utilize locally available data to ensure the check functions in low-connectivity areas and maintains high performance [cite:source3].
- **Requirement 4:** When a scan is blocked due to order status, the system must provide immediate haptic or visual feedback to the worker.
- **Requirement 5:** The system must prevent the worker from navigating to the item detail screen if the scanner-level check fails.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Local Data Only:** This solution must not trigger a network request during the scan to avoid latency; it relies on the existing data synchronization window [cite:source3].
- **Entry Point Specific:** This intervention is limited to the scanner interface; manual stage transitions within an already-opened item detail view are out of scope for this 'Small' size implementation.
- **Minimal UI Impact:** No new UI screens should be created; use existing alert or notification patterns to inform the user of a blocked scan.
- **Non-Interference:** The new check must not interfere with existing validations (e.g., user role permissions or item assignment) [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Scanning a barcode associated with a 'cancelled' order status results in a block and an error message [cite:source4].
- [ ] The system does not allow the item to transition to 'Work in Progress' (WIP) if the order is cancelled.
- [ ] Valid orders (e.g., 'confirmed') can still be scanned and processed with zero perceived delay.
- [ ] The scanner remains functional and performant even when the local database contains a high volume of items.
- [ ] The worker receives a clear explanation (e.g., "Order Cancelled - Do Not Process") when a scan is rejected.

# Edge-Native Event Mesh

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current system relies on periodic polling with a restrictive 120-day lookback window, causing significant sync latency and forcing a trade-off between performance and data accuracy [cite:source2, source5].
- **Business Goal:** Achieve near-instant parity between Shopify order states and the internal dashboard to improve operational responsiveness.
- **Hypothesis:** Migrating to an edge-native event mesh will eliminate the need for the 1-minute sync throttle and the "sync-on-access" pattern, resulting in a more resilient and fresh data layer [cite:source4, source5].
- **Success Metrics:**
    - **Sync Latency:** Reduction in the time from a Shopify update to dashboard visibility from >60 seconds to <5 seconds.
    - **Data Depth:** Successful processing of order updates for records older than 120 days without performance degradation [cite:source2].
    - **Reliability:** 100% successful validation of incoming Shopify signals using established security patterns [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-time Order Cancellation**
    - **User Intent:** A customer service representative cancels an order in Shopify and expects it to disappear or update immediately in the admin dashboard.
    - **Desired Experience:** Instead of waiting for a manual refresh or the 1-minute throttle to expire [cite:source4], the dashboard receives a push update via the Edge mesh, reflecting the "Cancelled" status within seconds of the action being taken in Shopify.

- **Scenario: Management of Aging Orders**
    - **User Intent:** An administrator needs to update a specialized order that was placed 150 days ago.
    - **Desired Experience:** Since the system is now event-driven, the 120-day lookback bottleneck is removed [cite:source2]. When the admin modifies the order in Shopify, the system processes the specific event regardless of how old the order is, ensuring historical records remain accurate without requiring a full system-wide sync [cite:source1].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must implement globally distributed intake points to receive and validate incoming Shopify lifecycle events [cite:source3].
- **Requirement 2:** Data updates must be processed atomically, ensuring that event-driven changes are merged into the existing relational structure without data loss [cite:source5].
- **Requirement 3:** The existing "sync-on-access" polling logic must be deprecated and replaced by a low-frequency maintenance sync used only for reconciliation [cite:source4].
- **Requirement 4:** The architecture must support filtering and routing events based on order age, allowing for the bypass of the legacy 120-day lookback filter [cite:source2].
- **Requirement 5:** All incoming event payloads must be cryptographically verified against a shared secret before processing to ensure authenticity [cite:source3].

---

## 4. Constraints & Guardrails
- **Security:** Every incoming event must undergo HMAC header verification; unverified payloads must be rejected immediately to prevent spoofing [cite:source3].
- **Consistency:** Event processing must handle out-of-order delivery from Shopify to ensure the final state in the database matches the latest Shopify reality.
- **Performance:** Edge processing must not introduce more than 200ms of overhead before acknowledging the event to the external provider.
- **Scope:** This solution replaces the primary sync mechanism but does not eliminate the need for an initial bulk import for new store connections.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard reflects a Shopify order status change in less than 5 seconds without a page reload.
- [ ] Orders older than 120 days are successfully updated via events, bypassing the legacy lookback window [cite:source2].
- [ ] The system rejects any event payload that fails HMAC verification [cite:source3].
- [ ] The 1-minute sync throttle is removed, and background polling frequency is reduced by at least 90% [cite:source4].
- [ ] Concurrent updates from multiple events for the same order are handled without creating duplicate or conflicting records.

# Hybrid Real-time Orchestrator

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current reliance on wide-window polling (120 days) creates a significant lag between Shopify updates and dashboard visibility, leading to operational friction when orders are cancelled or edited [cite:source1, source2].
- **Business Goal:** Enable real-time order visibility and state management to ensure warehouse and admin staff are always working with the most current order data.
- **Hypothesis:** By moving to a webhook-triggered orchestration model, we can reduce the global polling window to 24 hours without losing data accuracy, resulting in faster dashboard load times and immediate order updates [cite:source1].
- **Success Metrics:**
    - **Latency Reduction:** Average time from Shopify order update to admin dashboard reflection drops below 10 seconds.
    - **Payload Optimization:** Reduction in the volume of data fetched during standard background syncs by ~90% [cite:source2].
    - **Operational Accuracy:** Zero reported cases of "stale" order data (e.g., fulfilling a cancelled order) due to sync lag.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution.*

- **Scenario: Real-time Cancellation Handling**
    - **User Intent:** A customer cancels an order on Shopify, and the admin needs to see this immediately to stop fulfillment.
    - **Desired Experience:** Within seconds of the cancellation on Shopify, the admin dashboard updates the status of that specific order. The admin does not need to manually trigger a full refresh or wait for a 120-day polling cycle to catch the change [cite:source1].

- **Scenario: Efficient Morning Start**
    - **User Intent:** An administrator opens the dashboard in the morning to view the last 24 hours of activity.
    - **Desired Experience:** The dashboard loads significantly faster because the background "safety sync" only processes the last 24 hours of changes [cite:source2], while all specific order edits from overnight were already pushed to the database via real-time triggers.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do.*

- **Requirement 1:** The system must listen for and capture Shopify webhooks for `orders/create`, `orders/updated`, and `orders/cancelled` [cite:source5].
- **Requirement 2:** Upon receiving a valid webhook, the system must trigger a targeted synchronization for only the affected Order ID using the existing retrieval logic [cite:source4].
- **Requirement 3:** The global background polling window must be reduced from 120 days to 24 hours to serve as a high-performance safety net [cite:source2].
- **Requirement 4:** Incoming updates must be merged into the existing relational database while preserving any local status changes or workflow flags set within the admin tool [cite:source6].
- **Requirement 5:** The system must verify the authenticity of every incoming webhook using standard secure handshake protocols [cite:source5].
- **Requirement 6:** The system must maintain the existing 1-minute throttle for global syncs to prevent API rate limiting, while allowing webhook-triggered individual syncs to bypass this throttle [cite:source3].

---

## 4. Constraints & Guardrails

- **Sync Consistency:** The system must use the same data normalization and merging logic for both webhook-triggered syncs and global polling syncs to avoid data drift [cite:source6].
- **Reliability:** If a webhook fails to process, the 24-hour safety polling window must be able to recover the missing state during the next refresh.
- **Data Integrity:** No existing local workflow data (e.g., internal notes or custom statuses) should be overwritten by the Shopify sync [cite:source6].
- **Scope Limitation:** Full replacement of the polling architecture with an event-only mesh is out of scope; this is a hybrid model for safety.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete.*

- [ ] The dashboard reflects a Shopify order cancellation within 15 seconds of the event.
- [ ] Background sync operations process no more than 24 hours of data by default.
- [ ] Webhooks from unauthorized sources are identified and rejected without processing [cite:source5].
- [ ] An individual order sync updates all related relational tables (orders, line items, customers) correctly [cite:source6].
- [ ] System load during peak webhook activity does not impact dashboard responsiveness for other users.
- [ ] Manual "Force Sync" functionality remains available but defaults to the new, shorter lookback window.

# Direct Webhook Bridge

## 1. Context & Objectives

- **Problem Statement:** The administration dashboard currently relies on a "sync-on-access" polling pattern with a 1-minute throttle and restrictive lookback windows [cite:source4, source6]. This results in significant latency where order updates, such as cancellations, are not reflected in real-time [cite:source5].
- **Business Goal:** Transition the platform from a reactive polling model to a proactive, event-driven architecture for order management.
- **Hypothesis:** By implementing direct webhook handlers, we can bypass the 120-day lookback bottleneck and the sync-on-access delay, providing users with an always-current view of order statuses [cite:source5, source6].
- **Success Metrics:**
    - Reduction in order status update latency from minutes/hours to under 10 seconds.
    - 0% increase in database lock contention during high-volume webhook events.
    - Successful processing of 100% of verified Shopify webhook payloads.

---

## 2. User Scenarios

- **Scenario: Immediate Cancellation Awareness**
    - **User Intent:** An operations manager needs to stop production on an order as soon as it is cancelled in Shopify.
    - **Desired Experience:** When an order is marked as 'Cancelled' in Shopify, the internal dashboard updates its status instantly via a webhook handler. The manager sees the updated status without having to manually refresh the page or wait for the system to trigger its periodic polling routine [cite:source4, source5].

- **Scenario: Secure Automatic Order Ingestion**
    - **User Intent:** Ensure that new orders are populated in the relational database securely without manual intervention.
    - **Desired Experience:** As new orders are created in Shopify, the system receives a POST request. It automatically verifies the request's authenticity using HMAC signatures [cite:source3]. Once verified, the order data is unpacked directly into the relational tables, ensuring the dashboard is populated with fresh data while maintaining high security standards [cite:source2].

---

## 3. Functional Requirements

- **Requirement 1:** The system must expose dedicated API endpoints to receive `orders/create` and `orders/updated` webhook topics from Shopify.
- **Requirement 2:** Every incoming webhook must be validated using the Shopify HMAC signature header against the raw request body before processing [cite:source3].
- **Requirement 3:** Validated payloads must be normalized and merged directly into the relational database tables (e.g., `indubindu_orders`) [cite:source2].
- **Requirement 4:** Webhook handlers must be designed to handle idempotency, ensuring that duplicate webhook notifications do not create duplicate records or inconsistent states.
- **Requirement 5:** The system must maintain compatibility with the legacy JSON-blob state storage to ensure that the existing polling fallback can still reconcile data if needed [cite:source2].

---

## 4. Constraints & Guardrails

- **Non-Functional:** Webhook processing must complete within Shopify's required timeout window (typically 5 seconds) to avoid retries and eventual webhook suspension.
- **UX Guardrail:** Real-time updates should not cause disruptive UI jumps; the frontend should handle state updates gracefully via optimistic UI or unobtrusive notifications.
- **Data Integrity:** Webhooks must not overwrite local workflow statuses that are more advanced than the incoming Shopify state (e.g., local fulfillment status) [cite:source2].
- **Exclusion:** This implementation does not include a full background job queue (e.g., BullMQ); it is a direct bridge intended for immediate database updates.

---

## 5. Acceptance Criteria

- [ ] Incoming Shopify webhooks return a `200 OK` response immediately after signature verification and hand-off for processing.
- [ ] Requests with invalid HMAC signatures are rejected with a `401 Unauthorized` status [cite:source3].
- [ ] Order status changes (e.g., 'refunded', 'cancelled') are reflected in the relational database within 5 seconds of the Shopify event.
- [ ] The existing manual sync route (`/api/shopify/sync/route.ts`) continues to function without conflict for historical data recovery [cite:source1].
- [ ] Error logs are generated for any webhook payloads that fail normalization or database insertion.
- [ ] High-frequency updates for the same order ID are processed sequentially or via upsert to prevent race conditions.

# Real-time Sync with Integrity Guard

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current 24-hour sync window causes the system to 'lose track' of orders older than one day. If these orders are cancelled on Shopify, the manufacturing team continues to process them because the automated 'ghost script' incorrectly deletes records or fails to see the update [cite:source3, source5].
- **Business Goal:** Eliminate manufacturing waste and labor costs associated with 'ghost production' by ensuring 100% accuracy in cancellation detection for all items currently in the production pipeline.
- **Hypothesis:** By combining real-time webhooks with a background integrity checker that targets 'active' orders rather than 'recent' orders, we can maintain a performant 24-hour sync window without losing data integrity for long-lead items [cite:source3].
- **Success Metrics:**
    - 0% incidence of workers processing items that were cancelled >15 minutes ago on Shopify.
    - 100% reduction in manual admin-triggered syncs for the purpose of checking cancellations.
    - Elimination of hard-deletes from the manufacturing database during automated cleanup routines [cite:source2].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The Long-Lead Cancellation**
    - **User Intent:** A customer cancels a complex, custom order that was placed 4 days ago and is currently mid-production.
    - **Desired Experience:** Although the order is older than the 24-hour sync window, the system receives a real-time webhook and immediately flags the item as 'Cancelled' in the manufacturing queue [cite:source1]. The worker sees the update on their tablet and stops work instantly, preventing material waste.

- **Scenario: The Fail-Safe Recovery**
    - **User Intent:** Ensure data consistency even if a network outage causes the system to miss a Shopify webhook.
    - **Desired Experience:** A background integrity worker periodically scans all orders currently in an 'In-Progress' state. It specifically queries Shopify for the status of these IDs [cite:source5]. If it finds an order marked 'Cancelled' that the system missed, it updates the record and notifies the production supervisor, acting as a safety net for the event-driven system.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must update primary manufacturing tables (relational records) immediately upon receipt of a Shopify 'order/updated' or 'order/cancelled' webhook [cite:source1].
- **Requirement 2:** A background 'Integrity Guard' must be established to periodically verify the status of every order currently marked as 'active' in production, regardless of its creation date [cite:source3].
- **Requirement 3:** The existing 'ghost' cleanup logic must be transformed from a destructive deletion script into a non-destructive status verification routine [cite:source2].
- **Requirement 4:** Production queues must automatically refresh or highlight items that change to 'Cancelled' status to alert floor workers in real-time.
- **Requirement 5:** The system must maintain a log of 'Integrity Guard' corrections to help identify potential issues with webhook reliability.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Non-Destructive Data Policy:** The system must never perform a 'hard delete' of an order record once it has entered the manufacturing phase; it should only update statuses to 'Cancelled' or 'Archived' [cite:source2].
- **API Rate Limiting:** The Integrity Guard must implement intelligent batching to avoid exceeding Shopify API limits when verifying large numbers of active orders.
- **Polling Isolation:** The 24-hour window for *new* order ingestion must remain separate from the *status verification* window to maintain system performance [cite:source4].
- **Single Source of Truth:** Shopify remains the master status; the manufacturing database must always reconcile toward Shopify's state.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A webhook received for an order placed 10 days ago (outside the sync window) successfully updates the local status to 'Cancelled'.
- [ ] The Integrity Guard correctly identifies a cancellation that was simulated to skip the webhook layer.
- [ ] The manufacturing dashboard reflects status changes within 60 seconds of a webhook being received.
- [ ] No order items are deleted from the database by automated scripts during a full 7-day production cycle [cite:source2].
- [ ] The system handles bulk cancellation webhooks without data corruption or significant latency in the UI.
- [ ] Administrative logs show the Integrity Guard successfully running without triggering Shopify API rate limit errors.

# Relational Webhook Bridge

## 1. Context & Objectives

- **Problem Statement:** The current system relies on a broad 120-day polling window to detect order cancellations [cite:source2]. Reducing this window to 24 hours to improve performance creates a gap: cancellations for orders older than one day—common given production lead times—are missed because webhooks do not currently update the relational tables used by the manufacturing UI [cite:source1, source3].
- **Business Goal:** Enable a high-performance 24-hour polling window while maintaining 100% accuracy for order cancellations across the entire production pipeline.
- **Hypothesis:** By bridging Shopify webhooks directly to the normalized relational database, we can ensure that any cancellation event immediately updates the UI and manufacturing queues, regardless of how long ago the order was ingested.
- **Success Metrics:**
    - 0% occurrence of "ghost production" (manufacturing items that have been cancelled in Shopify) [cite:source3].
    - Reduction of manual "Force Sync" actions by administrators to reconcile order statuses.
    - Successful UI updates for cancellations on orders older than 24 hours within 60 seconds of the event.

---

## 2. User Scenarios

- **Scenario: Real-time Cancellation of Long-Lead Items**
    - **User Intent:** An administrator needs to ensure that a customer's cancellation for a custom order placed three days ago is immediately reflected on the shop floor.
    - **Desired Experience:** When the order is marked as cancelled in Shopify, the system receives a webhook. The "Relational Bridge" identifies the order in the production tables and marks it as cancelled [cite:source1]. The manufacturing team sees the item disappear from their active queue instantly, preventing wasted labor on a "ghost" item [cite:source3].

- **Scenario: Safe Maintenance of Production State**
    - **User Intent:** The system must periodically clean up old data without accidentally deleting active production items that are outside the 24-hour sync window.
    - **Desired Experience:** Because the webhook bridge keeps the relational tables accurate in real-time, the system can distinguish between an order that is simply "old" and one that is "cancelled." Automated cleanup scripts will no longer perform hard deletes of active items just because they aren't in the recent 24-hour polling cache [cite:source5].

---

## 3. Functional Requirements

- **Requirement 1:** The webhook processing logic must be extended to update the `indubindu_orders` and `indubindu_order_items` relational tables directly upon receipt of a `orders/updated` or `orders/cancelled` event [cite:source1].
- **Requirement 2:** The system must implement the same status mapping logic used in polling—checking `cancelledAt` timestamps and specific fulfillment strings—to ensure consistency between the two data sources [cite:source4].
- **Requirement 3:** Webhook-driven updates must be able to target orders that fall outside the active polling lookback period (e.g., orders 2–120 days old) [cite:source2].
- **Requirement 4:** The existing hard-delete logic in background cleanup scripts must be modified to use the relational status (updated by webhooks) as the source of truth rather than just the presence of an item in the polling cache [cite:source5].
- **Requirement 5:** Update notifications must be propagated to the frontend React hooks to trigger UI refreshes when a relational status change occurs [cite:source1].

---

## 4. Constraints & Guardrails

- **Database Integrity:** All relational table updates triggered by webhooks must be wrapped in transactions to prevent partial updates to order items.
- **Conflict Resolution:** In the event of a race condition between a webhook and a poll, the system should prioritize the most recent Shopify `updated_at` timestamp.
- **Out-of-Order Events:** The bridge must verify that a webhook event is newer than the existing database record before applying updates to prevent reverting to an older state.
- **Scope Limitation:** This solution does not replace the polling sync for new order ingestion; it specifically targets status-consistency for existing orders.

---

## 5. Acceptance Criteria

- [ ] Webhook events successfully update the `fulfillment_status` and `cancelled_at` fields in the relational Postgres tables [cite:source1].
- [ ] Cancellations for orders placed >24 hours ago are correctly reflected in the UI without a manual refresh [cite:source2].
- [ ] The mapping logic for "cancelled," "returned," and "rto" statuses is identical between the polling service and the webhook handler [cite:source4].
- [ ] Cleanup scripts no longer delete active production items that are missing from the 24-hour polling cache but still present in the relational database [cite:source5].
- [ ] System logs confirm that webhooks are successfully bypassing the legacy JSONB-only update path for all incoming Shopify events [cite:source1].

# Segmented Polling Sync

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Reducing the Shopify sync window to 24 hours to improve performance inadvertently prevents the system from detecting cancellations for orders older than one day, leading to wasted production effort on cancelled items [cite:source1].
- **Business Goal:** Optimize synchronization performance by minimizing the volume of data fetched from Shopify while ensuring production data integrity is never compromised.
- **Hypothesis:** By separating the discovery of new orders from the status tracking of active orders, we can achieve high performance without the "ghost production" risks associated with a narrow sync window [cite:source2].
- **Success Metrics:**
    - 0% "ghost production" instances where workers process orders cancelled more than 24 hours ago.
    - 80%+ reduction in the number of orders queried during standard background syncs compared to the legacy 120-day window [cite:source4].
    - Successful prevention of accidental "ghost item" deletions for orders in the manufacturing pipeline [cite:source5].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Efficient Daily Sync**
    - **User Intent:** As a system administrator, I want the dashboard to update quickly with the latest orders from Shopify.
    - **Desired Experience:** The system periodically polls Shopify using a narrow 24-hour window. This ensures that new customer orders appear in the manufacturing queue within minutes, while keeping the system responsive by avoiding heavy historical data transfers [cite:source2].

- **Scenario: Late-Stage Cancellation Detection**
    - **User Intent:** As a production manager, I need to know if an order that has been in the workshop for three days is cancelled by the customer.
    - **Desired Experience:** Even though the order is 72 hours old (outside the standard 24h discovery window), the system includes this specific order ID in a targeted status check. When it detects a cancellation timestamp on Shopify, it automatically flags the order as cancelled in the workshop dashboard, preventing further labor costs [cite:source1, source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must implement a "discovery polling" window limited to the last 24 hours to ingest newly created Shopify orders [cite:source2].
- **Requirement 2:** The system must maintain a list of "active IDs" (orders currently in production status) and perform a targeted status-only poll for these specific IDs regardless of their creation date [cite:source2].
- **Requirement 3:** The targeted polling must specifically check for cancellation attributes, including cancellation timestamps and fulfillment status changes [cite:source3].
- **Requirement 4:** The automated data cleanup process must be modified to exclude any items currently flagged as being in production, even if they fall outside the 24-hour sync window [cite:source5].
- **Requirement 5:** The system must update the internal manufacturing status immediately upon detecting a cancellation during any tier of polling [cite:source1].

---

## 4. Constraints & Guardrails
- **No Webhook Reliance:** This solution must function purely through optimized polling logic and should not require any changes to or dependencies on the Shopify webhook infrastructure [cite:source2].
- **API Rate Limiting:** The targeted check for active IDs must be batched to ensure it does not exceed Shopify API rate limits, especially when production volume is high.
- **Passive Remediation:** Status updates detected via polling should follow the existing manual/passive remediation workflow rather than triggering automated destructive actions outside of the standard cancellation flow [cite:source2].
- **Data Consistency:** The solution must ensure that the targeted poll updates all relevant internal tables used by the manufacturing UI to prevent data mismatch [cite:source1].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] New Shopify orders are successfully imported within the configured discovery window.
- [ ] An order created 48 hours ago and subsequently cancelled on Shopify is correctly marked as cancelled in the manufacturing view [cite:source1].
- [ ] Orders that are 31+ days old but still "In Production" are not deleted by background cleanup scripts [cite:source4, source5].
- [ ] The system does not attempt to poll the full 120-day history during standard periodic refreshes [cite:source4].
- [ ] Targeted status checks for active production items do not cause measurable performance degradation in the user interface.# Secure Edge Update Proxy

## 1. Context & Objectives

- **Problem Statement:** The mobile application is unable to submit task updates because the database strictly requires an 'authenticated' role for writes [cite:source1], whereas the app currently operates using an 'anonymous' role [cite:source2]. Direct attempts to write data from the client are blocked by security policies [cite:source3].
- **Business Goal:** Enable field workers to reliably sync task progress and completion data to the central database while maintaining a high security posture.
- **Hypothesis:** By introducing a secure server-side proxy that validates requests and performs updates with elevated privileges, we can restore application functionality without exposing sensitive administrative keys to the mobile client [cite:source4].
- **Success Metrics:**
    - 100% success rate for task completion submissions from the mobile app.
    - Zero exposure of administrative (service role) keys in the mobile binary or network traffic.
    - Zero modifications required to existing 'authenticated' Row-Level Security policies.

---

## 2. User Scenarios

- **Scenario: Field Worker Task Completion**
    - **User Intent:** A field worker finishes an assigned task and marks it as "Complete" in the Android app.
    - **Desired Experience:** The app should immediately confirm that the progress is saved. Behind the scenes, the app sends a request to the proxy layer, which verifies the submission and updates the record. The worker should not see any "permission denied" errors, despite the app not having a direct database session [cite:source1, source2].

- **Scenario: Secure Request Validation**
    - **User Intent:** A malicious actor attempts to send a malformed or unauthorized update request to the system.
    - **Desired Experience:** The proxy layer acts as a gatekeeper. It identifies that the request does not meet the necessary validation criteria (e.g., invalid data format or unauthorized IDs) and rejects the update before it ever reaches the database, protecting the integrity of the task records.

---

## 3. Functional Requirements

- **Requirement 1:** The system must provide a dedicated API endpoint (Edge Proxy) that accepts task update requests from the mobile application.
- **Requirement 2:** The proxy must be capable of executing database updates using administrative privileges that bypass standard client-side RLS restrictions [cite:source1].
- **Requirement 3:** The mobile app must transmit its internal identity tokens (e.g., Firebase ID) to the proxy for verification [cite:source5].
- **Requirement 4:** The proxy must perform data validation on the payload (e.g., checking field types and task IDs) before initiating any database write operations.
- **Requirement 5:** The mobile application must be updated to route its data sync logic through this proxy instead of attempting direct table modifications [cite:source3].

---

## 4. Constraints & Guardrails

- **No Client-Side Secrets:** Under no circumstances should administrative or service-level keys be stored or transmitted to the mobile application [cite:source4].
- **Single Purpose:** The proxy must be restricted to processing specific task-related updates rather than acting as a general-purpose database gateway.
- **Latency:** The proxy layer must introduce less than 200ms of additional latency compared to a direct database call to ensure a responsive user experience.
- **Error Handling:** The proxy must return clear, non-sensitive error messages to the mobile app if a validation or database update fails.

---

## 5. Acceptance Criteria

- [ ] The mobile application successfully triggers the proxy endpoint when a user completes a task.
- [ ] Task records in the database are updated correctly even though the mobile client remains 'anonymous' to the database [cite:source2].
- [ ] All administrative keys are managed exclusively on the server side [cite:source4].
- [ ] The proxy rejects requests that do not include the required worker identity information [cite:source5].
- [ ] The database RLS policies remain intact and continue to block unauthorized direct writes from the 'anonymous' role [cite:source1].

# Secure Identity Bridging for Mobile Task Completion

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Logistics workers cannot update task statuses because the mobile app communicates with the database using an anonymous identity, which is blocked by security policies requiring a verified user ID [cite:source1, source4].
- **Business Goal:** Enable reliable field data synchronization while maintaining a high security posture and clear audit trails of which worker updated which record.
- **Hypothesis:** By bridging the existing Firebase login token to the database client [cite:source3], the app will correctly assume the 'authenticated' role, satisfying security policies and allowing data to flow seamlessly [cite:source2].
- **Success Metrics:**
    - Elimination of database '403 Forbidden' errors during task completion.
    - 100% of 'order_items' updates correctly attributed to a valid user ID in the database logs.
    - Zero impact on app startup time or user login friction.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Field Worker Task Completion**
    - **User Intent:** A delivery worker needs to mark an item as "Delivered" or "Updated" while in the field.
    - **Desired Experience:** The worker signs into the app via their Google/Firebase account [cite:source3]. When they tap "Complete Task," the app immediately syncs this change to the cloud database. The worker sees a success confirmation, and the office staff sees the update credited to that specific worker's ID, rather than an anonymous entry [cite:source1].

- **Scenario: Automatic Session Restoration**
    - **User Intent:** A worker re-opens the app after it was closed in the background.
    - **Desired Experience:** The app restores the worker's session automatically. Behind the scenes, the system ensures the database connection is re-authenticated with the current identity token before any background sync tasks run, preventing data loss or sync errors during the transition.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must detect when a user has successfully authenticated via the mobile identity provider.
- **Requirement 2:** The database client must be updated to use the verified user's session as soon as the identity token is available [cite:source2].
- **Requirement 3:** All subsequent database write operations must carry the authenticated user's context to satisfy server-side security rules [cite:source1].
- **Requirement 4:** The bridge must automatically handle token refreshes to ensure the database session does not expire while the app is in use.
- **Requirement 5:** The app must clear the database session context immediately upon user logout to prevent unauthorized access on shared devices.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Security:** High-privilege "service role" keys must never be embedded in the mobile application to bypass security checks [cite:source4].
- **Non-Functional:** The bridging logic must not introduce more than 200ms of latency during the login flow.
- **Scope:** This solution focuses strictly on the client-side identity bridge; it does not involve modifying existing database security policies (RLS) or creating new server-side API endpoints.
- **Reliability:** Data sync must be gracefully paused if the identity bridge fails, rather than attempting to send unauthenticated requests that will be rejected [cite:source1].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Database client transitions from 'anon' to 'authenticated' role immediately after a successful Google Sign-In.
- [ ] Users can successfully perform updates to the task items table without encountering permission errors [cite:source1].
- [ ] Verification that the `auth.uid()` variable is correctly populated in the database context during an update operation.
- [ ] App logs no longer show authentication-related failures during the `mockBackend` sync process.
- [ ] The app remains secure by continuing to use restricted client-side keys rather than administrative keys [cite:source4].

# SQL Policy Adjustment for Anonymous Task Updates

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The mobile application is currently unable to sync task updates to the database because the security policy requires an 'authenticated' role, while the app identifies as 'anon' [cite:source1, source2]. This causes workers to lose progress and prevents the central system from tracking task completion [cite:source3].
- **Business Goal:** Restore the ability for field workers to complete tasks and sync data to the central database immediately, with minimal development effort.
- **Hypothesis:** Relaxing the write policy for the 'anon' role on the order items table will eliminate the synchronization blockage without introducing the security risks of using administrative keys [cite:source4].
- **Success Metrics:**
    - 100% success rate for data sync requests originating from the mobile app worker task flow.
    - Zero code changes required in the mobile application repository.
    - Successful validation that the 'anon' role can only update existing records, preventing blind data injection.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Field Task Completion**
    - **User Intent:** A field worker completes a physical task and marks it as "Done" in the mobile application.
    - **Desired Experience:** The app should immediately and silently sync this change to the cloud database. Even though the worker is logged in via Firebase, the system should allow the update to pass through to the database using the app's default connection [cite:source2, source3]. The worker should see a success confirmation without any "Permission Denied" errors [cite:source1].

- **Scenario: Offline-to-Online Sync**
    - **User Intent:** A worker completes several tasks while in a low-connectivity area and later returns to a stable connection.
    - **Desired Experience:** The mobile app's background sync process attempts to push all pending updates to the database. The database must accept these updates from the anonymous connection session [cite:source3], ensuring that the central records are updated accurately with the worker's progress from earlier in the day.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The database must permit update operations from unauthenticated (anonymous) sessions for the order items table [cite:source1].
- **Requirement 2:** The system must verify that any update request from an anonymous session corresponds to a record that already exists in the database.
- **Requirement 3:** The solution must function without requiring the mobile application to provide or manage a database-specific authentication token [cite:source2].
- **Requirement 4:** The solution must be implemented entirely within the database configuration layer to ensure immediate deployment [cite:source1].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **No Client-Side Code Changes:** This solution must not require any updates to the mobile app's logic, identity management, or synchronization code [cite:source2, source3].
- **Service Role Prohibition:** The mobile application is strictly forbidden from using administrative or service-level keys to bypass security [cite:source4].
- **Scoped Access:** The relaxation of policies must be limited to the specific tables and operations required for task completion (updates), rather than granting broad read/write access to all tables.
- **No Identity Bridging:** Unlike sibling options, this solution does not attempt to link Firebase identities to database roles; it treats the mobile app as a trusted anonymous client.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The database accepts 'UPDATE' commands on the order items table from an anonymous connection role [cite:source1].
- [ ] The mobile application's background sync process completes without triggering 401 Unauthorized or 403 Forbidden errors [cite:source3].
- [ ] The 'anon' role is still prohibited from deleting records or inserting arbitrary new records without appropriate validation.
- [ ] No changes to the mobile application's initialization or authentication provider are required for success [cite:source2].
- [ ] The solution is deployed using the existing database migration framework [cite:source1].

# Robust Multi-Variant Matching

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Manufacturing workers frequently experience "No indubindu_order_items row was updated" errors because the system fails to match scanned barcodes containing suffixes (like -KK or ::KK) with their database records, which often use canonical IDs or different suffix conventions [cite:source2, source3].
- **Business Goal:** Minimize worker downtime and data entry errors by ensuring 100% scan reliability across all hardware types and piece-tracking scenarios.
- **Hypothesis:** By querying for all possible valid variants of a barcode simultaneously (multi-variant matching), we will eliminate lookup misses caused by inconsistent suffix formatting [cite:source1].
- **Success Metrics:**
    - 0% recurrence of the "No row updated" error during valid item scans [cite:source2].
    - < 500ms latency for barcode-to-item resolution despite the expanded search criteria.
    - 100% consistency in item identification between the Mobile Scanner and the Web Admin dashboard [cite:source5, source9].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The High-Volume Scanner**
    - **User Intent:** A worker scans a high volume of items using a hardware scanner that automatically appends piece-specific suffixes (e.g., `-KP`).
    - **Desired Experience:** The system immediately recognizes the scan as the base item, updates the stage in the database, and provides positive feedback without requiring the worker to re-scan or manually strip the suffix [cite:source1, source8].
- **Scenario: Cross-Station Piece Tracking**
    - **User Intent:** A worker scans an item that was previously identified with a `::KK` suffix at a different station, but their current scanner uses a standard hyphen `-KK`.
    - **Desired Experience:** The system resolves both variants to the same canonical identity, ensuring that the item's history and current status remain synchronized across the manufacturing floor [cite:source1, source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must generate a comprehensive list of all valid identifier variants (canonical, double-colon suffix, and hyphenated suffix) for any scanned barcode [cite:source1].
- **Requirement 2:** Database lookups must search for all generated variants in a single operation rather than performing sequential retries [cite:source2, source6].
- **Requirement 3:** Matching logic must be standardized across the local mobile application cache and the remote persistent database [cite:source3, source7].
- **Requirement 4:** The system must treat `-` and `::` as interchangeable piece separators during the validation and matching phases [cite:source4, source8].
- **Requirement 5:** Item identification must be consistent across manufacturing (mobile) and administrative (web) platforms [cite:source5, source9].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Uniqueness Integrity:** Multi-variant matching must not violate existing database uniqueness constraints; only one canonical record should ever match the generated variant set [cite:source6, source11].
- **Performance:** Multi-variant queries must use indexed lookups (e.g., IN clauses) rather than wildcard or pattern matching to maintain sub-second response times.
- **Scope:** This solution focuses exclusively on barcode/identity resolution and does not address physical label printing or hardware configuration changes.
- **Error Handling:** If no variant matches any record, the system must provide a clear "Item Not Found" message rather than a generic synchronization error [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Scanning `ITEM-123`, `ITEM-123-KK`, and `ITEM-123::KK` all resolve to the same database record [cite:source1, source2].
- [ ] The system performs a single multi-target database query rather than multiple fallback attempts [cite:source6].
- [ ] Local memory lookups in the mobile app return the same item as direct database queries [cite:source3, source7].
- [ ] Validation logic correctly accepts hyphenated suffixes even if the internal record stores them with double colons [cite:source4, source8].
- [ ] Administrative views correctly display the history for an item regardless of which variant was used during the scanning process [cite:source5, source10].

# Unified Backend Barcode Resolution

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** When workers scan QR codes with piece suffixes (e.g., ::KK), the system fails to persist updates to the database because it queries for the raw, un-normalized barcode string, resulting in a "No row updated" error [cite:source1][cite:source6].
- **Business Goal:** Improve data integrity and worker throughput by ensuring that item identity is correctly resolved regardless of the suffix format used on the physical label [cite:source6].
- **Hypothesis:** Consolidating the barcode normalization logic so it is applied *before* lookups in both memory and the database will eliminate resolution failures caused by suffix mismatches [cite:source1][cite:source2].
- **Success Metrics:**
    - 0% occurrence of "No indubindu_order_items row was updated" errors for valid item scans.
    - Consistent item resolution behavior between the mobile application's local cache and the remote database [cite:source2].
    - Successful processing of barcodes using both `-` and `::` suffix separators [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Scanning Piece-Specific Labels**
    - **User Intent:** A manufacturing worker scans a label for a specific piece of an order (e.g., "ORDER-123-KK").
    - **Desired Experience:** The system immediately recognizes "ORDER-123-KK" as the canonical item "ORDER-123". The worker sees the item status update in the app, and the change is successfully saved to the backend database without errors [cite:source5][cite:source6].
- **Scenario: Resolving Format Variances**
    - **User Intent:** A worker scans a barcode that uses a legacy or different separator format (e.g., "ITEM::KP" instead of "ITEM-KP").
    - **Desired Experience:** The system handles the separator variation transparently. The backend normalization logic treats both formats as equivalent, successfully matching the scan to the intended record in both local memory and the database sync [cite:source3][cite:source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must pre-emptively normalize all scanned barcodes by stripping suffixes before initiating any search query (local or remote) [cite:source1].
- **Requirement 2:** Use a unified set of normalization rules for both memory-based lookups and database synchronization to ensure cross-layer consistency [cite:source2][cite:source7].
- **Requirement 3:** Support multiple suffix delimiters (including `-` and `::`) to ensure compatibility with different scanner outputs and labeling standards [cite:source3][cite:source4].
- **Requirement 4:** Validation guards (which verify if a scan is valid for a given item) must perform comparisons using normalized values to prevent false rejection of valid scans [cite:source3].
- **Requirement 5:** The normalization process must be non-destructive to the original scan data for logging purposes while using the "clean" version for all identity resolution.

---

## 4. Constraints & Guardrails
- **Uniqueness Preservation:** The normalization logic must not result in collisions that would violate database-level unique constraints for barcodes [cite:source11].
- **Performance:** Normalization must occur in-memory prior to the query to avoid complex SQL transformations that could degrade database performance [cite:source1].
- **Scope:** This solution focuses on identity resolution for existing items; it does not address the creation of new items with duplicate barcodes.
- **Backward Compatibility:** Existing items stored without suffixes must remain resolvable by their exact barcode string.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A scan containing a suffix (e.g., `-KK`) successfully triggers a database update even if the database record only contains the canonical ID [cite:source1].
- [ ] Lookups performed against the application's local memory return the same result as lookups performed against the remote database for the same suffixed token [cite:source2].
- [ ] Scans using `::` separators are correctly identified and processed by the system validation guards [cite:source3].
- [ ] The "No row updated" error is no longer triggered during the standard item assignment and stage transition workflow [cite:source6].
- [ ] UI feedback correctly reflects the successful database persistence of the scan [cite:source5].

# Targeted Persistence Normalization

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** When workers scan QR codes with piece suffixes (e.g., ::KK or -KP), the system fails to update the database record because the lookup query uses the raw barcode, while the database only recognizes the canonical version [cite:context, cf_006].
- **Business Goal:** Ensure accurate production tracking and eliminate data discrepancies between the factory floor and the web-based management dashboard [cite:context].
- **Hypothesis:** Normalizing the scanned barcode immediately before the database synchronization query will resolve the persistence failure without requiring a complex overhaul of the entire application state [cite:cf_006, option_1].
- **Success Metrics:**
    - Zero reported instances of the "No row updated" error during valid barcode scans.
    - 100% match rate between factory scans (including suffixed variants) and database record updates.
    - No performance degradation in the synchronization flow between the mobile app and Supabase [cite:cf_002].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Scanning a Piece-Specific QR Code**
    - **User Intent:** A worker scans a specific piece (e.g., ITEM-001-KK) to mark it as "Completed" in the current stage.
    - **Desired Experience:** The app should immediately recognize the scan, and the background synchronization process should successfully map that piece-specific tag back to the main item record in the database, updating the status for both the worker and the management team [cite:cf_005].
- **Scenario: Resolving Hardware Variances**
    - **User Intent:** A worker uses a third-party scanner that outputs a hyphen suffix (-KK) instead of the internal colon format (::KK).
    - **Desired Experience:** The system should remain resilient to these format variances during the database update phase by stripping the suffix entirely before attempting to locate the row in the remote database [cite:cf_005, cf_006].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must identify and remove piece-specific identifiers (such as KK, KP, or other stage indicators) from a scanned barcode before querying the remote database [cite:cf_005].
- **Requirement 2:** The normalization must occur as a pre-processing step for the database update query, ensuring the query searches for the canonical item ID [cite:cf_006].
- **Requirement 3:** The persistence logic must support multiple suffix formats, including both hyphens and colons, to maintain compatibility with different scanning hardware [cite:cf_005].
- **Requirement 4:** (Isolation) This fix must be applied specifically to the database persistence layer to minimize risk to other parts of the application, such as UI display or memory-based lookups [cite:option_1, option_2].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Constraint 1:** The solution must not modify the original barcode stored in the user's local application memory; normalization is strictly for the database lookup phase [cite:option_1].
- **Constraint 2:** The synchronization must remain atomic; if the normalized lookup fails to find a record, the system should follow existing error-handling and refresh protocols [cite:cf_002].
- **Constraint 3:** No changes should be made to the database schema or the unique index constraints on the barcode column [cite:cf_011].
- **Exclusion:** Updating the memory-based item lookup logic or UI validation is out of scope for this specific "Targeted" approach [cite:option_1, option_2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A barcode scan containing `::KK` successfully updates the base item record in the remote database.
- [ ] A barcode scan containing `-KP` (hyphen variant) successfully updates the base item record in the remote database.
- [ ] The "No indubindu_order_items row was updated" error is no longer triggered by suffix mismatches during synchronization [cite:context].
- [ ] Scans of canonical barcodes (those without suffixes) continue to update the database correctly without regression.
- [ ] The web dashboard reflects status changes made via suffixed scans in real-time [cite:cf_002].

# Materialized Metrics & Summary Tables

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The administration dashboard relies on real-time scans of historical order data to calculate current inventory and wage categories, leading to performance degradation and 10-second timeouts as the database grows [cite:source1, source2].
- **Business Goal:** Ensure the administrative platform remains scalable and responsive by decoupling daily reporting metrics from raw historical logs.
- **Hypothesis:** By introducing a persistent summary layer for pre-calculated metrics, we can achieve sub-second response times for core dashboards regardless of the total number of orders in the system [cite:source2, source3].
- **Success Metrics:**
    - Inventory and Wage API response times reduced by >90% for large datasets.
    - Zero statement timeouts reported on the inventory dashboard [cite:source1].
    - Elimination of client-side data "bucketing" or manual deduplication for high-volume metrics [cite:source4].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-time Inventory Audit**
    - **User Intent:** An inventory manager needs to see the current stock levels across all product variants to make restocking decisions.
    - **Desired Experience:** Upon opening the inventory view, the numbers load instantly. The system does not hang while recalculating levels from years of history; instead, it simply displays the pre-calculated "current state" which has been updated as orders were fulfilled [cite:source2, source5].

- **Scenario: High-Volume Wage Reporting**
    - **User Intent:** A payroll administrator needs to view the list of unique product categories that qualified for wages during the last quarter.
    - **Desired Experience:** The administrator selects the date range and immediately sees a deduplicated list of categories. The system retrieves this from a specialized index or summary table rather than downloading every individual order item to perform deduplication in the browser [cite:source3, source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must maintain a persistent "Current Stock" record for every product variant that reflects the net result of all historical transactions.
- **Requirement 2:** The system must maintain a deduplicated registry of active wage/product categories to avoid redundant scans of the order history [cite:source3].
- **Requirement 3:** Summary data must be updated automatically whenever an order is created, modified, or cancelled to ensure data consistency.
- **Requirement 4:** Dashboard interfaces must retrieve data exclusively from the summary layer rather than performing aggregate calculations on raw transaction tables [cite:source2].
- **Requirement 5:** The system must support a "Rebuild" mechanism to re-synchronize summary tables from raw data in the event of a data integrity discrepancy.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Consistency:** The summary layer must be consistent with raw order data within a maximum window of 5 seconds.
- **Write Performance:** The overhead of updating summary tables during order creation must not exceed 200ms to avoid impacting the checkout experience.
- **Pagination Support:** While the summary layer provides totals, the system must still support drill-downs into historical records using optimized pagination [cite:source1].
- **No PII in Summaries:** Summary tables should only store metrics and identifiers, not sensitive customer information.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The inventory dashboard loads in <500ms even when 100,000+ historical order items exist [cite:source2].
- [ ] The wage category list is retrieved via a single-row-per-category query rather than an unfiltered full-table scan [cite:source3].
- [ ] A new order successfully increments/decrements the summary stock levels immediately upon completion.
- [ ] The application no longer performs manual JS-side loops to bucket or group large quantities of order data [cite:source4].
- [ ] Database resource usage (CPU/Memory) during dashboard loads is reduced significantly compared to the current "select all" approach [cite:source5].

# High-Performance Data Processing & Paginated Views

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Current administrative views for inventory and wages are becoming unusable due to unfiltered table scans and in-memory data processing that trigger database timeouts as the order history grows [cite:source1, source2].
- **Business Goal:** Ensure the administrative dashboard remains performant and reliable for high-volume operations, preventing system stalls during critical inventory checks or wage calculations.
- **Hypothesis:** Moving complex data transformations to the database layer (RPCs) and enforcing UI-driven pagination will eliminate the linear performance degradation caused by "full scan" patterns [cite:source2, source3].
- **Success Metrics:**
    - Elimination of 504 Gateway Timeouts on `/api/inventory` and `/api/wages` routes.
    - Dashboard views load initial results in under 3 seconds regardless of total record count.
    - Database memory usage per request reduced by shifting filtering and deduplication to the query level.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Efficient Inventory Auditing**
    - **User Intent:** An inventory manager needs to check current stock levels derived from recent order history.
    - **Desired Experience:** Instead of waiting for the system to scan thousands of historical rows in the background [cite:source2], the manager sees a paginated list immediately. As they navigate through pages, only the necessary slice of data is computed on the fly, ensuring the UI never freezes or times out within the 10-second window [cite:source5].
- **Scenario: Streamlined Wage Type Management**
    - **User Intent:** An administrator needs to view a unique list of product types to configure wage rules.
    - **Desired Experience:** The system provides a clean, deduplicated list of product types directly from the server. The admin doesn't experience the lag previously caused by the application pulling every single order item just to find unique names [cite:source1].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must compute inventory levels and wage categories using server-side logic rather than fetching raw data for client-side processing [cite:source1, source2, source3].
- **Requirement 2:** All data-heavy management views must implement page-based navigation (e.g., 50 items per page) to prevent fetching more data than can be displayed.
- **Requirement 3:** The system must utilize optimized database procedures for complex aggregations, leveraging the existing architecture for high-performance data operations [cite:source4].
- **Requirement 4:** Filter and search operations must be executed at the database level so that only matching records are transferred over the network.
- **Requirement 5:** Global unique lists (e.g., product types) must be generated using efficient server-side deduplication rather than full-table retrieval [cite:source1].

---

## 4. Constraints & Guardrails
- **Timeouts:** All data processing operations must complete within 10 seconds to avoid client-side connection drops [cite:source5].
- **Batch Limits:** Individual data requests must not exceed 1000 rows, adhering to established API safety limits [cite:source5].
- **Structural Consistency:** The solution must use the existing database infrastructure for logic offloading, ensuring consistency with current administrative bulk-actions [cite:source4].
- **Scope Exclusion:** This solution does not include the creation of new persistent summary tables (Materialized Views); it focuses on optimizing on-demand calculations and fetching strategies.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The `/api/inventory` route returns data for a specific page without scanning the entire historical dataset [cite:source2].
- [ ] The `/api/wages` route provides a distinct list of product types without performing an unfiltered select of all items [cite:source1].
- [ ] Dashboard components no longer perform JS-side bucketing of large datasets; data arrives pre-structured from the server [cite:source3].
- [ ] Navigation between pages in the administrative views remains responsive ( < 1s latency between page clicks).
- [ ] Error handling is implemented to catch and report if a paginated request fails to meet the 10-second timeout [cite:source5].

# Targeted SQL & Column Optimization

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Critical administrative routes are performing inefficient full-table scans and in-memory processing of entire order histories, leading to slow load times and frequent request timeouts [cite:source4].
- **Business Goal:** Ensure the operational stability of the wage management and inventory tracking features by reducing the technical overhead of data fetching.
- **Hypothesis:** By implementing precise database queries (selecting only required columns and performing de-duplication at the source), we can eliminate immediate timeouts without a full architectural redesign.
- **Success Metrics:**
    - API response time for the Wages product-type list remains under 1 second [cite:source1].
    - Inventory catalog requests avoid the 10-second client-side timeout [cite:source3].
    - Database query logs show a 0% failure rate for 'Statement Timeout' errors on the `/api/wages` and `/api/inventory` endpoints.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Wage Category Selection**
    - **User Intent:** An administrator wants to see a list of unique product types to configure wage rates.
    - **Desired Experience:** The administrator clicks the category dropdown and sees the list immediately. The system should not hang or crash even if there are hundreds of thousands of historical orders, because it is only retrieving the unique names rather than every historical record [cite:source1].

- **Scenario: Inventory Catalog Review**
    - **User Intent:** An inventory manager needs to check current stock levels across all variants.
    - **Desired Experience:** The list loads smoothly without "Request Failed" errors. The system efficiently fetches only the IDs and stock counts needed for the current view, staying within safe data transfer limits [cite:source2, source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must use database-native unique identification (de-duplication) for retrieving category and product type lists [cite:source1].
- **Requirement 2:** All data fetching for the inventory catalog must specify exact attributes required for display instead of retrieving entire object records [cite:source2].
- **Requirement 3:** Database queries must incorporate existing row limits to prevent unbounded data fetching that triggers safety failures [cite:source3].
- **Requirement 4:** Data processing that reduces result set size (filtering, distinct counts) must occur before data is sent to the application server.

---

## 4. Constraints & Guardrails
- **Scope Limitation:** This solution does not include introducing new summary tables or materialized views (handled in separate L-size proposal).
- **Interface Stability:** Changes must be restricted to the data-fetching layer; the API response structure must remain unchanged to avoid breaking existing UI components.
- **Logic Preservation:** Optimizations must not alter the calculation logic for inventory levels or wage totals; only the *efficiency* of the retrieval is in scope.
- **Technology Constraint:** No new database drivers or external caching layers are to be introduced in this small-size fix.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The Wages API no longer fetches individual order rows to generate a list of unique product types [cite:source1].
- [ ] Inventory catalog queries explicitly request named columns instead of using global wildcards [cite:source2].
- [ ] Both the Wages and Inventory endpoints successfully return data within the 1000-row system limit without error [cite:source3].
- [ ] End-to-end testing confirms that inventory counts displayed to the user remain identical to the pre-optimization state.
- [ ] Dashboard load times are verified to be under the 10-second threshold in a production-like environment with large datasets [cite:source3].

# Local-First Verification Engine

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Current session validation relies on a slow remote fallback path that introduces significant latency (up to 2 seconds) when local verification fails or credentials are misconfigured [cite:source1][cite:source2].
- **Business Goal:** Provide a "zero-latency" feel for administrators accessing the dashboard by ensuring all authentication checks are performed locally on the server.
- **Hypothesis:** By eliminating the remote Identity Toolkit fallback and hardening the local RSA verification engine, we can reduce average dashboard load times by over 500ms for users experiencing fallback triggers [cite:source3].
- **Success Metrics:**
    - Zero (0) calls made to the Google Identity Toolkit `accounts:lookup` API during standard operations.
    - P99 session verification latency under 50ms.
    - 0% increase in authentication errors following the removal of the remote fallback path.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Dashboard Access**
    - **User Intent:** An administrator opens the web-admin dashboard to manage users.
    - **Desired Experience:** The system instantly validates their session using cached local keys. There is no perceived "hang" or loading spinner during the authentication phase, even if the primary admin credentials have minor configuration gaps that previously triggered slow lookups [cite:source2].
- **Scenario: Robust Key Rotation**
    - **User Intent:** A user logs in exactly when Google rotates its public security keys.
    - **Desired Experience:** The engine uses its tiered cache to identify that local keys are stale and fetches the new set in a non-blocking or highly optimized manner [cite:source4]. The user experience remains fast, and the system does not fall back to the slow remote API just because a key changed.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must perform all session token validations using local RSA signature verification exclusively [cite:source3].
- **Requirement 2:** The remote Identity Toolkit API fallback path must be completely removed from the production authentication flow [cite:source1].
- **Requirement 3:** The engine must implement a tiered in-memory cache for public keys with proactive background refreshing to prevent "cold start" latency [cite:source4].
- **Requirement 4:** The system must implement a "fail-fast" policy; if a token cannot be verified locally, it must be rejected immediately rather than attempting secondary remote lookups [cite:source2].
- **Requirement 5:** The engine must provide detailed internal logging for verification failures (e.g., expired vs. invalid signature) to assist in debugging without needing remote API feedback.

---

## 4. Constraints & Guardrails
- **Security Parity:** The local-first engine must support the full RS256 signature standard to ensure no degradation in security posture compared to the Admin SDK [cite:source3].
- **Performance Budget:** Session verification must never exceed 50ms, regardless of cache state.
- **Availability:** The system must gracefully handle temporary unavailability of the external key metadata service by serving from an expired cache for a limited grace period.
- **Scope:** This redesign is limited to the server-side verification engine; changes to the client-side login UI are out of scope.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The slow remote fallback path is physically removed from the codebase and cannot be triggered [cite:source1].
- [ ] Session verification successfully validates standard Firebase ID tokens using only local resources [cite:source3].
- [ ] The tiered cache successfully refreshes keys before they expire according to provider metadata [cite:source4].
- [ ] Authentication latency remains consistent (under 50ms) across 1,000 consecutive requests.
- [ ] System correctly rejects expired or malformed tokens without attempting any network calls to the Identity Toolkit [cite:source2].

# Server-Side Token Caching

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users experience significant intermittent delays (up to 2 seconds) because the system frequently falls back to a slow remote API for session validation when local verification fails [cite:source1].
- **Business Goal:** Improve the perceived performance and reliability of the web-admin dashboard for internal stakeholders.
- **Hypothesis:** Implementing a session-level cache for validation results will bypass the slow verification path for 95% of active user requests, leading to a snappier administrative experience.
- **Success Metrics:**
    - Reduction in P95 dashboard load times from >2000ms to <150ms for active sessions.
    - Elimination of redundant remote Identity Toolkit API calls for already-validated users [cite:source1].
    - Zero security regressions related to token expiration or revocation.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The High-Frequency Administrator**
    - **User Intent:** An administrator needs to perform several rapid updates across different pages of the management console.
    - **Desired Experience:** After the initial login—which may take slightly longer—every subsequent page transition or form submission feels instantaneous. The system remembers the user's validated status locally, avoiding the "spinning wheel" typically associated with remote credential checks [cite:source1, source2].

- **Scenario: Seamless Session Continuity**
    - **User Intent:** A user returns to an open dashboard tab after a short break to continue their work.
    - **Desired Experience:** Upon clicking a navigation link, the page loads immediately without a re-authentication delay. Because the server has cached the valid session state from 10 minutes ago, it doesn't need to re-verify signatures or reach out to external services [cite:source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must maintain a high-speed, server-resident cache that maps valid session tokens to their verification status.
- **Requirement 2:** Each cache entry must include a TTL (Time-To-Live) that is strictly bound to the original token's expiration date.
- **Requirement 3:** When a request is received, the system must check the cache before attempting either the local RSA verification or the remote fallback API [cite:source2, source1].
- **Requirement 4:** The cache must be automatically invalidated if a user explicitly logs out or if the server detects a security anomaly.
- **Requirement 5:** The caching layer must support unique keys per user/session to prevent cross-account authorization errors.

---

## 4. Constraints & Guardrails
- **Security Priority:** Cached session data must never persist longer than the original JWT expiration provided by the authentication provider.
- **Memory Safety:** The cache must implement a least-recently-used (LRU) eviction policy or a maximum size limit to prevent server memory exhaustion.
- **Scope Limitation:** This feature is focused on optimizing *valid* sessions; it is not intended to fix underlying configuration issues with service accounts or public key fetching [cite:source3].
- **No PII Persistence:** The cache should store the verification *result* and minimal metadata, avoiding the storage of sensitive user profile data in unencrypted memory.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The system successfully serves repeated authentication checks from the cache without hitting the Identity Toolkit API [cite:source1].
- [ ] Latency for a cached session check is measured at <10ms, significantly faster than the RSA check [cite:source2].
- [ ] Session tokens are automatically purged from the cache the moment they expire according to their timestamp.
- [ ] High-volume load testing confirms that the in-memory cache does not cause server instability or memory leaks.
- [ ] Administrative logs confirm a drastic reduction in "fallback" events for returning users.

# Configuration & Local Path Hardening

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The administration dashboard currently suffers from intermittent but severe latency (up to 2 seconds) during login and navigation because the system frequently defaults to a slow remote fallback when local session verification fails or is misconfigured [cite:source5, source6].
- **Business Goal:** Improve the perceived performance and reliability of the internal admin tools by ensuring authentication is nearly instantaneous.
- **Hypothesis:** Hardening the existing configuration and local verification paths will allow 99% of requests to bypass the slow remote API, reducing average authentication latency by over 90%.
- **Success Metrics:**
    - 95th percentile (P95) authentication latency remains under 50ms.
    - 90% reduction in calls to the Google Identity Toolkit API (the "slow path") [cite:source5].
    - Zero "Authentication Configuration Error" reports from developers during local setup.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Rapid Admin Navigation**
    - **User Intent:** An administrator needs to perform multiple updates across several dashboard pages in quick succession.
    - **Desired Experience:** Every page load feels immediate. The system validates their session locally using cached keys [cite:source3, source4], avoiding the 500-2000ms "hang" that previously occurred when the system reached out to external Google APIs for every validation [cite:source6].
- **Scenario: Environment Troubleshooting**
    - **User Intent:** A developer is setting up a new environment or staging server and needs to verify Firebase connectivity.
    - **Desired Experience:** If the Firebase service account credentials are incomplete or incorrectly formatted, the system provides a clear, immediate error during startup [cite:source1]. This prevents the system from entering a degraded state where it silently relies on the slow fallback path due to missing primary credentials.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must validate all required Firebase authentication environment variables (JSON credentials or individual keys) at application startup [cite:source1].
- **Requirement 2:** Local RSA verification must be hardened to support all valid RS256 signatures provided by Firebase, ensuring the "medium path" is the primary successful path [cite:source4].
- **Requirement 3:** The public key fetching mechanism must include automated retry logic to ensure that transient network issues do not cause the local key cache to remain empty [cite:source2, source3].
- **Requirement 4:** Implement comprehensive logging that triggers whenever the system is forced to use the slow remote fallback, specifying the reason (e.g., "key expired", "config missing", "invalid local signature") [cite:source5].
- **Requirement 5:** The system must refresh the local public key cache proactively before expiration to ensure zero-downtime key rotation [cite:source3].

---

## 4. Constraints & Guardrails
- **No New Infrastructure:** This solution must not introduce external caching layers like Redis or Memcached; it must remain self-contained within the existing application environment.
- **Security Parity:** Local verification must adhere to the same cryptographic standards as the Google Admin SDK to ensure no degradation in security posture [cite:source4].
- **No API Redesign:** This project focuses on fixing existing paths; it should not involve a full redesign of the authentication engine or session management logic.
- **Compliance:** All authentication logging must omit sensitive data such as actual token strings or private key contents.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The application fails to start and provides a descriptive error if required Firebase credentials are missing from the environment [cite:source1].
- [ ] Performance testing confirms that a valid session token is verified in under 20ms under normal operating conditions [cite:source4].
- [ ] Public keys are successfully retrieved from the Google metadata service and stored in-memory [cite:source2].
- [ ] The cache refresh logic correctly interprets the `Cache-Control` header to manage key expiration [cite:source3].
- [ ] Logs confirm that the system only falls back to the Identity Toolkit API in extreme edge cases (e.g., service account revokes) rather than standard operations [cite:source5, source6].

# Durable State-Driven Sync

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current dashboard relies on ephemeral "fire-and-forget" signals that frequently fail due to race conditions or silent connection drops, forcing Admins to manually refresh to see accurate worker status [cite:source1, source4].
- **Business Goal:** Ensure the Web Admin provides a reliable, real-time ground truth of operations without requiring user intervention, increasing trust in the digital dispatch system.
- **Hypothesis:** By moving from signal-based updates to a durable state-driven sync log, we can guarantee that every update is eventually delivered to the dashboard, regardless of when the client connects or if a transient error occurs [cite:source3].
- **Success Metrics:**
    - 0% reported instances of "data stale" requiring manual refresh.
    - 100% delivery rate for worker status updates to active dashboard sessions.
    - Dashboard achieves data parity within 2 seconds of a client re-establishing a lost connection.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Monitoring in Unstable Networks**
    - **User Intent:** An Admin monitors field workers from a mobile workstation with intermittent Wi-Fi.
    - **Desired Experience:** When the Wi-Fi drops, the dashboard stays in its last known state. As soon as the connection returns, the system automatically fetches any missed status changes from the durable log and updates the UI instantly without the Admin noticing a "stale" state or needing to reload [cite:source2, source3].

- **Scenario: High-Volume Operational Dispatch**
    - **User Intent:** An Admin manages 50+ workers during a peak shift where updates occur every few seconds.
    - **Desired Experience:** Instead of individual signals potentially being lost in the noise or arriving out of order [cite:source1], the dashboard subscribes to a consistent stream of database changes. The UI reflects the true state of the database at all times, ensuring dispatch decisions are made on current data.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must record every task mutation (status change, assignment) into a persistent database log to prevent data loss during signal failures [cite:source1].
- **Requirement 2:** The dashboard must automatically detect connection loss and initiate a "catch-up" sync upon restoration to retrieve missed updates [cite:source3].
- **Requirement 3:** Real-time updates must be driven by database state changes (CDC) rather than application-layer broadcasts to ensure the UI matches the actual data [cite:source1, source2].
- **Requirement 4:** The dashboard must manage its own subscription lifecycle, ensuring it is ready to receive updates before displaying the initial data set to the user [cite:source2].
- **Requirement 5:** The system must provide a visual indicator of the "Sync Status" to inform the Admin if they are viewing live or potentially delayed data.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Privacy:** The sync log must respect all existing data access permissions; an Admin should only receive updates for workers they are authorized to view.
- **Performance:** The synchronization logic must handle up to 100 concurrent worker updates per minute without degrading dashboard responsiveness.
- **Storage Management:** Persistent sync logs should have an automated cleanup policy (e.g., records older than 24 hours are purged) to prevent unbounded database growth.
- **UI Stability:** The dashboard should use smart reconciliation to prevent UI "flicker" when catching up on a batch of missed updates.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard successfully updates its state when a worker mutation occurs, even if the worker app experiences a brief network hiccup during transmission [cite:source1].
- [ ] If the Admin's browser tab is backgrounded for 10 minutes and then focused, it automatically reconciles any changes made during that period [cite:source2].
- [ ] The system recovers gracefully from database connection timeouts without requiring a full page reload [cite:source3].
- [ ] Verification that all task updates are visible in the dashboard within 1 second of the database transaction being committed.
- [ ] The Admin can view a "Connected" status indicator that confirms the real-time sync is active.

# API-Proxy Broadcast Gateway

## 1. Context & Objectives

- **Problem Statement:** The current real-time refresh system is unreliable because the mobile app attempts to send signals before a connection is fully established, causing updates to be lost [cite:source1]. Simultaneously, the admin dashboard lacks the resilience to recover from transient connection drops or initialization delays [cite:source3, source4].
- **Business Goal:** Ensure the Web Admin dashboard provides an accurate, real-time view of field operations to prevent dispatching errors and reduce manual administrative overhead.
- **Hypothesis:** Centralizing the broadcast logic on the server—which maintains a more stable connection—and upgrading the dashboard to use a managed synchronization lifecycle will eliminate 100% of the current signal loss issues.
- **Success Metrics:**
    - 0% signal loss rate between mobile mutations and dashboard updates.
    - 50% reduction in connection churn for active dashboard sessions [cite:source5].
    - Positive validation from admins regarding real-time data accuracy.

---

## 2. User Scenarios

- **Scenario: Real-Time Progress Tracking**
    - **User Intent:** An Admin monitors the dashboard to see when a worker completes a high-priority task.
    - **Desired Experience:** When the worker submits an update on the mobile app, the mutation triggers a server-side broadcast [cite:source6]. The server verifies the signal and relays it to the dashboard. The dashboard, maintaining a resilient connection, receives the signal immediately and updates the UI without the Admin needing to press 'Refresh'.

- **Scenario: Recovering from Network Instability**
    - **User Intent:** An Admin is viewing the dashboard on a laptop with an unstable office Wi-Fi connection.
    - **Desired Experience:** If the connection to the real-time service drops, the managed synchronization hook detects the 'closed' or 'error' status [cite:source3]. It automatically attempts to re-establish the subscription once the network is restored, ensuring no updates are missed once the dashboard is back online, rather than failing silently [cite:source4].

---

## 3. Functional Requirements

- **Requirement 1:** The system must deprecate direct mobile-to-service broadcasting in favor of an API-based proxy that handles the subscription lifecycle server-side [cite:source1, source2].
- **Requirement 2:** The Admin dashboard must implement a managed synchronization hook that centralizes connection logic, including retries and status monitoring [cite:source3].
- **Requirement 3:** The dashboard must remain in a 'pending sync' state until a valid user session is confirmed, then automatically initialize the real-time connection [cite:source4].
- **Requirement 4:** The connection manager must prevent unnecessary client recreation to minimize overhead and connection churn [cite:source5].
- **Requirement 5:** All real-time signals must be debounced on the client side to prevent UI flickering during rapid bursts of field activity.

---

## 4. Constraints & Guardrails

- **Managed Communication:** All broadcast signals must pass through the server-side API; no client-side direct-send logic should remain in the mobile application.
- **Connection Lifecycle:** Real-time subscriptions must be explicitly closed when the dashboard component unmounts to prevent memory leaks or ghost connections.
- **Performance:** Re-synchronization logic must not introduce more than a 200ms delay in the UI response time.
- **Scope Limitation:** This solution focuses on the *signaling* layer. It does not replace the existing data fetching logic; it only ensures the *trigger* for that fetching is reliably delivered.

---

## 5. Acceptance Criteria

- [ ] Mobile mutations successfully trigger the server-side broadcast gateway [cite:source2, source6].
- [ ] The dashboard successfully initializes the real-time channel only after a session is verified [cite:source4].
- [ ] The dashboard UI automatically reloads data upon receiving a broadcast signal.
- [ ] The system handles 'Error', 'Timed Out', and 'Closed' connection statuses by attempting a managed reconnect [cite:source3].
- [ ] The application no longer creates multiple redundant connection instances during a single session [cite:source5].

# Hardened Realtime Broadcast

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Field worker updates frequently fail to reach the Web Admin dashboard in real-time, forcing dispatchers to manually reload the page to see accurate task statuses [cite:source5]. This is caused by race conditions in the mobile app's signal dispatch and fragile connection management in the web browser [cite:source1, source2].
- **Business Goal:** Improve operational efficiency for dispatchers by providing a reliable, "zero-touch" live dashboard experience.
- **Hypothesis:** By enforcing a "wait-for-subscription" pattern and improving error resilience in the existing broadcast architecture, we can resolve synchronization issues without a costly architectural overhaul.
- **Success Metrics:**
    - 99.9% delivery success rate for 'refresh' signals sent from the mobile app.
    - Zero reported instances of "stale data" requiring a manual browser refresh after a worker update.
    - 50% reduction in WebSocket connection churn in the Web Admin [cite:source4].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-time Task Completion**
    - **User Intent:** A field worker completes a task and wants the dispatcher to see the update immediately.
    - **Desired Experience:** When the worker taps "Complete," the mobile app ensures the refresh signal is successfully received by the cloud infrastructure before concluding the background sync [cite:source1]. The dispatcher's screen updates within seconds without them touching the mouse.

- **Scenario: Recovering from Dashboard Sleep**
    - **User Intent:** A dispatcher returns to their desk after their laptop was in sleep mode.
    - **Desired Experience:** As soon as the network connection is restored, the dashboard identifies that the previous real-time channel is closed or errored [cite:source3]. It automatically re-establishes the subscription without requiring a full page reload, catching any updates missed during the disconnect.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The mobile application must verify that it has successfully joined the notification channel before attempting to broadcast a refresh signal [cite:source1].
- **Requirement 2:** The mobile application must maintain the connection long enough to receive a server acknowledgement of the broadcast before disposing of the connection resources [cite:source1].
- **Requirement 3:** The Web Admin must initialize its real-time listener as soon as valid credentials are available, independent of subsequent data reloads [cite:source2].
- **Requirement 4:** The system must detect and respond to channel errors (e.g., timeouts, unexpected closures) by implementing an exponential backoff retry strategy [cite:source3].
- **Requirement 5:** The Web Admin must utilize a persistent connection instance to prevent unnecessary reconnections when the UI re-renders [cite:source4].

---

## 4. Constraints & Guardrails
- **Architecture Stability:** This solution must iterate on the existing "Broadcast" pattern and must not introduce new persistent database tables (CDC) or polling mechanisms.
- **Mobile Resource Usage:** Connection hardening must not significantly increase battery consumption or data usage for field workers; connections should remain short-lived on mobile.
- **UI Neutrality:** Improving the sync logic should not alter the dashboard's visual design or existing layout.
- **Security:** Ensure that the "hardened" broadcast signals do not bypass existing authentication checks for the real-time service.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Mobile app successfully broadcasts signals even when the network has high latency, by waiting for subscription confirmation [cite:source1].
- [ ] Web Admin dashboard automatically reconnects to the refresh channel if the internet connection is toggled off and back on [cite:source3].
- [ ] Real-time subscription state is logged for troubleshooting (e.g., 'subscribed', 'error', 'closed') without failing silently [cite:source3].
- [ ] Rapid navigation within the Web Admin does not create multiple duplicate WebSocket connections [cite:source4].
- [ ] The dashboard successfully reloads data when a signal is received, even if the signal arrives while a previous data fetch is still in progress [cite:source2].

# Native Realtime DB Sync

## 1. Context & Objectives

- **Problem Statement:** Administrative actions (e.g., updating inventory, orders, or user roles) are currently throttled by a hardcoded 2.5-second delay [cite:source1]. This delay exists to ensure a manual broadcast signal propagates to the dashboard, but it makes the UI feel sluggish and unresponsive to the user [cite:source5].
- **Business Goal:** Improve operational efficiency for admins by removing artificial latency from all database mutation workflows [cite:source2].
- **Hypothesis:** Replacing the manual broadcast mechanism with native database-level subscriptions will eliminate the 2.5s API wait time while ensuring the dashboard remains reactive and accurate [cite:source3, source5].
- **Success Metrics:**
    - Average latency for mutation APIs (e.g., `updateInventoryInDb`) drops by >80%.
    - Zero instances of manual 'refresh' signals remaining in the server-side codebase.
    - Dashboard updates automatically reflect database changes within 500ms of transaction completion.

---

## 2. User Scenarios

- **Scenario: Rapid Inventory Management**
    - **User Intent:** An inventory manager needs to update stock levels for several items in quick succession.
    - **Desired Experience:** After clicking "Save," the UI should confirm the change instantly. The user should not see a loading spinner or experience a multi-second hang. The dashboard data for that item should update automatically as the transaction finishes in the background.

- **Scenario: Order Fulfillment Processing**
    - **User Intent:** A warehouse staff member marks an order as 'Processed' and expects the dashboard queue to update.
    - **Desired Experience:** The transition between 'Pending' and 'Processed' should be immediate for the user [cite:source2]. The native database listener should catch the status change and update the dashboard view without the backend having to send a specific 'refresh' command [cite:source3].

---

## 3. Functional Requirements

- **Requirement 1:** The system must utilize native database-level event streams (e.g., Supabase Realtime) instead of a custom broadcast channel [cite:source1, source3].
- **Requirement 2:** All administrative mutation functions (Orders, Items, Inventory, User Management) must return a response to the client immediately after the database transaction is committed [cite:source2, source5].
- **Requirement 3:** The dashboard must subscribe to specific tables and record-level changes to minimize unnecessary global data reloads [cite:source3].
- **Requirement 4:** The existing UI debounce logic must be preserved to prevent flickering during high-frequency updates (e.g., bulk route changes) [cite:source4].
- **Requirement 5:** The system must handle automatic resynchronization if the database stream connection is lost and subsequently restored.

---

## 4. Constraints & Guardrails

- **No Manual Signaling:** The use of manual broadcast signals or artificial `setTimeout` calls in the API response path is strictly prohibited.
- **Performance:** Database-level subscriptions must be configured to only listen to relevant tables to avoid performance overhead on the client [cite:source2].
- **Legacy Support:** The solution must cover all 8+ entry points currently using the legacy broadcast signal to ensure no part of the admin dashboard becomes "stale" [cite:source2].
- **Scalability:** The subscription model should support multiple concurrent admin users without hitting database connection limits.

---

## 5. Acceptance Criteria

- [ ] Mutation API calls (e.g., `updateOrderInDb`) complete in under 500ms in standard network conditions [cite:source5].
- [ ] The dashboard UI correctly reflects data changes made by other users or background processes without a page refresh.
- [ ] All code paths involving the previous 2.5s wait logic have been removed [cite:source1].
- [ ] Data consistency is maintained: if a database update fails, the dashboard does not show a false-positive update.
- [ ] The UI remains responsive and does not "lock up" or flicker during bulk data updates [cite:source4].

# Edge Function Signal Proxy

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Administrative actions (updates to orders, items, or inventory) are currently throttled by a hardcoded 2.5-second wait time required for real-time signal broadcasting [cite:source1]. This makes the system feel unresponsive and slow to users performing routine data management [cite:source5].
- **Business Goal:** Improve the perceived performance and efficiency of the admin dashboard by removing synchronous infrastructure delays from the critical path of user actions [cite:source2].
- **Hypothesis:** By moving the 2.5s signaling logic to a specialized proxy, we can return API responses instantly while ensuring the dashboard still refreshes in the background, leading to a significantly improved user experience.
- **Success Metrics:**
    - 100% reduction in the 2.5s blocking delay for write-heavy API routes [cite:source1].
    - Zero regression in dashboard data freshness (UI still reloads when changes occur) [cite:source4].
    - Successful utilization of existing Edge Function infrastructure for background tasks [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Bulk Inventory Update**
    - **User Intent:** An operations manager needs to update inventory counts for multiple items quickly.
    - **Desired Experience:** Upon clicking "Save," the manager receives an immediate confirmation that the changes were applied. They can move to the next task instantly while the dashboard in the background automatically refreshes its view a second later [cite:source4, source5].
- **Scenario: Team Member Management**
    - **User Intent:** An admin adds a new team user to the system.
    - **Desired Experience:** The admin sees the user added to the list immediately. The backend handles the necessary synchronization signals via the proxy without forcing the admin to wait for the signaling infrastructure to acknowledge the broadcast [cite:source2].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must trigger a refresh signal proxy immediately following any successful database mutation for core entities (Orders, Items, Users, Inventory) [cite:source2].
- **Requirement 2:** API routes must respond to the client as soon as the database update is confirmed and the proxy call is initiated, without waiting for the proxy's completion.
- **Requirement 3:** The proxy must handle the necessary subscription and broadcasting wait times (approx. 2.5s) in an isolated environment [cite:source1].
- **Requirement 4:** The existing dashboard refresh logic (including the 450ms debounce) must remain functional to prevent multiple rapid reloads [cite:source4].
- **Requirement 5:** The solution must utilize existing infrastructure to avoid introducing new third-party dependencies [cite:source3].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Reliability:** The proxy call must be robust; if the signaling proxy is temporarily unavailable, it should not cause the primary database mutation to fail.
- **Cost Efficiency:** Execution of the proxy must stay within the existing infrastructure's free or current tier limits [cite:source3].
- **Latency Budget:** The overhead of calling the proxy from the API must be negligible (target < 50ms).
- **Scope:** This solution specifically addresses the signaling delay and does not involve re-architecting how the dashboard listens for or handles data [cite:source4].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Write-heavy API responses return in < 300ms (previously ~2800ms) [cite:source1, source5].
- [ ] The dashboard UI reloads automatically after an update is performed in a separate session [cite:source4].
- [ ] Signaling logic is successfully offloaded to the Edge Function environment [cite:source3].
- [ ] Error handling ensures that a failure in the signaling proxy does not result in a 500 error for the user's primary action.
- [ ] No changes are required to the frontend subscription logic; it continues to receive 'refresh' events as before [cite:source1, source4].

# Async Background Signal

## 1. Context & Objectives

- **Problem Statement:** Administrative users experience a consistent 2.5-second lag whenever they update data (orders, inventory, team members) because the system waits for a UI synchronization signal to confirm delivery before completing the request [cite:source1, source5].
- **Business Goal:** Improve the perceived performance and responsiveness of the Web Admin system to support high-velocity operations like bulk routing and inventory management [cite:source2].
- **Hypothesis:** By executing the UI refresh signal as a background task, we can reduce API latency by over 90% without compromising the real-time accuracy of the dashboard [cite:source3].
- **Success Metrics:**
    - **Latency Reduction:** Mutation API response times drop from ~2600ms to <250ms.
    - **Refresh Reliability:** 100% of dashboard instances continue to reload automatically following a background update.
    - **User Satisfaction:** Elimination of the perceived "hang" state during routine administrative tasks.

---

## 2. User Scenarios

- **Scenario: Real-Time Inventory Adjustment**
    - **User Intent:** An admin updates the stock level for a high-demand item and needs to move to the next item immediately.
    - **Desired Experience:** The user clicks "Save," and the success confirmation appears almost instantly. In the background, the system ensures that any other open dashboard sessions see the updated stock level within a few seconds without making the active admin wait [cite:source4].

- **Scenario: Bulk Order Management**
    - **User Intent:** An operator routes a large batch of orders to a new fulfillment center.
    - **Desired Experience:** Each update operation completes in milliseconds. The system handles the necessary "refresh" signals in the background, preventing the UI from locking up or showing a loading spinner for every single order in the batch [cite:source2].

---

## 3. Functional Requirements

- **Requirement 1:** The system must decouple the database mutation logic from the UI broadcast logic.
- **Requirement 2:** Data mutation APIs must return a response to the user as soon as the database transaction is finalized.
- **Requirement 3:** The UI refresh signal must be dispatched as a non-blocking background task that does not hold the primary request-response cycle open [cite:source3].
- **Requirement 4:** The 2.5-second mandatory wait period for signal subscription confirmation must be removed from the critical path [cite:source1].
- **Requirement 5:** The solution must preserve the existing "refresh" event structure to ensure compatibility with current dashboard listeners [cite:source4].

---

## 4. Constraints & Guardrails

- **Infrastructure Stability:** The solution must utilize existing platform capabilities (e.g., background execution threads) rather than introducing external message queues or new dependencies [cite:source3].
- **Consistency Model:** The system will move to an "eventually consistent" UI model where the dashboard might refresh a few hundred milliseconds after the API call finishes, which is acceptable given existing frontend debouncing [cite:source4].
- **Error Handling:** Failures in the background broadcast task must be logged silently and must not cause the primary user action (the DB write) to fail or roll back.
- **Scope:** This solution specifically addresses the latency in the broadcast signal; it does not replace the broadcast mechanism with native database replication [cite:sibling_native_realtime_sync].

---

## 5. Acceptance Criteria

- [ ] Administrative write operations (Item update, Order update, etc.) consistently respond in under 300ms in production-like environments.
- [ ] The dashboard successfully triggers a data reload when a mutation occurs on a different session.
- [ ] Background tasks are verified to execute to completion even after the HTTP response has been sent to the client.
- [ ] No regression in data integrity; database writes must remain the primary priority and succeed independently of the broadcast signal.
- [ ] The hardcoded 2500ms timeout is eliminated from the system's execution path [cite:source1].

# Unified Production Notes System

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Current synchronization logic explicitly overwrites internal manufacturing instructions with incoming Shopify data [cite:source1], while UI fallback mechanisms risk leaking internal notes into customer-facing fields [cite:source2].
- **Business Goal:** Protect proprietary manufacturing IP and workflow integrity by ensuring internal notes are never lost or exposed during external data syncs.
- **Hypothesis:** By decoupling the storage layers [cite:source3] and implementing a reconciliation middleware, we will provide a stable source of truth for both factory workers and managers [cite:source5].
- **Success Metrics:**
    - 0% data loss rate for internal manufacturing notes during Shopify sync cycles.
    - 100% removal of internal data from customer-facing fields in the mobile application.
    - Positive usability score from factory managers regarding the clarity of internal vs. external note separation.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Preserving High-Priority Manufacturing Logic**
    - **User Intent:** A factory manager needs to add a specific "Manager Note" about a material substitution that should not be visible to the customer.
    - **Desired Experience:** The manager enters the note in the dashboard. Later, when the customer updates their shipping address on Shopify, the sync engine triggers. The manager's substitution note remains intact and isolated, rather than being overwritten by the generic Shopify order update [cite:source1].
- **Scenario: Conflict-Free Worker Fulfillment**
    - **User Intent:** A worker needs to see clear instructions for a specific item without confusion from old customer requests.
    - **Desired Experience:** The worker opens the Order Detail Screen. They see two clearly labeled sections: "Customer Request" and "Factory Instructions." Because the system no longer uses risky fallback logic [cite:source2], the worker is never confused by seeing a customer's old shipping note in the "Manager Note" slot [cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must utilize dedicated, isolated storage for internal manufacturing notes that is physically distinct from Shopify-provided JSON data [cite:source3].
- **Requirement 2:** A sync reconciliation layer must be established to prioritize local administrative changes over incoming remote data for specific internal fields.
- **Requirement 3:** The UI must implement a dual-view system that explicitly categorizes notes as "Internal" (Manager/Worker) or "External" (Customer) without utilizing fallbacks between the two [cite:source2].
- **Requirement 4:** All existing partial implementations of the decoupled note system (currently existing only in UI types) must be unified under this new storage architecture [cite:source4].
- **Requirement 5:** The system must support the migration of existing "Manager Notes" currently trapped in temporary JSON storage to the new isolated storage structure.

---

## 4. Constraints & Guardrails
- **Offline Resilience:** The sync middleware must handle note reconciliation even if the device has been offline during multiple Shopify updates.
- **Performance:** Database migrations and the new reconciliation layer must not increase order sync latency by more than 10%.
- **UI Consistency:** The separation of notes must be enforced across all mobile screens, including the Worker Dashboard and Item Detail views [cite:source5].
- **Zero-Leakage Policy:** Internal manufacturing notes must never be included in any automated customer-facing exports or emails.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The database schema is updated to include dedicated columns for internal notes [cite:source3].
- [ ] A Shopify sync operation successfully updates order details without modifying the newly isolated internal note fields [cite:source1].
- [ ] The "Manager Note" field in the UI displays as empty if no internal note exists, rather than falling back to order notes [cite:source2].
- [ ] All worker-facing screens correctly distinguish between customer instructions and manager instructions [cite:source5].
- [ ] Existing data in the "raw" JSON column is successfully migrated to the new dedicated storage for all active orders.

# Decoupled Storage for Internal Manufacturing Notes

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Internal manufacturing instructions are frequently lost or corrupted because they share the same JSON-based storage fields as customer-facing notes, which are overwritten during Shopify synchronizations [cite:source1][cite:source2]. Additionally, UI logic incorrectly falls back to customer notes when internal notes are missing, leading to data confusion [cite:source3].
- **Business Goal:** Ensure absolute data integrity for manufacturing workflows by physically separating internal administrative notes from external platform data.
- **Hypothesis:** Completing the work initiated in PR #14—specifically adding a dedicated database column and removing sync-level dependencies—will permanently stop internal data loss [cite:source5].
- **Success Metrics:**
    - Zero instances of internal note overwrites during Shopify syncs.
    - 100% removal of UI fallback logic that mixes internal and external note fields.
    - Successful migration of existing legacy notes to the new isolated storage structure.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution.*

- **Scenario: Production Manager adding sensitive workflow notes**
    - **User Intent:** A manager wants to add a specific instruction regarding a fabric defect that the customer should not see.
    - **Desired Experience:** The manager enters the note in the "Manager Note" field. They can trust that this note is saved in a secure, internal-only location [cite:source4]. Even if the order is refreshed from Shopify later that day to update a shipping address, the manager's note remains intact and is never merged with the customer's order notes [cite:source2].

- **Scenario: Workshop Worker viewing task instructions**
    - **User Intent:** A worker needs to see the specific manufacturing instructions for an item on their dashboard.
    - **Desired Experience:** The worker opens the order and sees a clearly labeled "Worker Note." Because the system no longer uses fallbacks, if the field is empty, the worker knows there are no internal instructions, rather than being shown a customer's generic order note which might be irrelevant to their specific task [cite:source6].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do.*

- **Requirement 1:** The database schema must include a dedicated column for internal administrative notes, independent of the raw JSON blob [cite:source4].
- **Requirement 2:** The synchronization engine must be updated to exclude the new internal notes column from any merge or overwrite operations initiated by external platforms like Shopify [cite:source2].
- **Requirement 3:** Update the internal update logic to stop the automated synchronization between the internal note field and customer-facing instructions [cite:source1].
- **Requirement 4:** The mobile application UI must strictly display data from the dedicated internal notes field without falling back to secondary fields like `orderNotes` or `sharedInstructions` [cite:source3][cite:source6].
- **Requirement 5:** Provide a one-time migration utility to move existing internal notes stored in the JSON blob into the new dedicated column.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Privacy:** Internal notes must never be synchronized back to Shopify or any other customer-facing platform.
- **UI Consistency:** The distinction between "Manager Notes" (internal) and "Customer Notes" (external) must be visually distinct in all dashboard views [cite:source6].
- **Performance:** Database migrations must be performant and not lock the orders table for extended periods during high-traffic sync windows.
- **Backward Compatibility:** During the transition, the UI must handle orders that have not yet been migrated without crashing.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete.*

- [ ] A dedicated `admin_notes` column is present in the database schema [cite:source4].
- [ ] Shopify sync tests confirm that updating an order via the API does not change the value of the `admin_notes` column [cite:source2].
- [ ] The "Worker Note" and "Manager Note" fields in the mobile app only show data from the internal storage, with no fallbacks to customer data [cite:source3].
- [ ] Updating an internal note no longer triggers an automatic update to the `sharedInstructions` or `itemNotes` within the JSON column [cite:source1].
- [ ] A successful migration of existing data has been verified in the staging environment.

# Defensive JSON Guardrail

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Internal manufacturing notes (admin notes) are frequently overwritten during Shopify synchronization or general item updates because the system logic treats all note fields as a single synchronized unit within the JSON storage [cite:source1, source2]. Additionally, the UI mistakenly displays customer-facing notes in internal fields if the internal field is empty, creating confusion and data leakage [cite:source3, source5].
- **Business Goal:** Protect the integrity of internal production workflows by ensuring that manufacturing-specific instructions are never lost or conflated with customer-facing data.
- **Hypothesis:** By hardening the application logic that governs how the existing JSON column is updated and viewed, we can isolate internal notes from external updates without the complexity of a database migration [cite:source4].
- **Success Metrics:**
    - Zero reported cases of internal note data loss following a Shopify sync.
    - 100% elimination of "Customer Notes" appearing in the "Worker/Manager Note" UI slots.
    - Successful deployment of note protection logic without altering the existing database schema.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Protecting Local Instructions during Sync**
    - **User Intent:** A Production Manager adds a specific instruction for a seamstress to an order item. Later, the order is updated in Shopify (e.g., shipping address change).
    - **Desired Experience:** When the system syncs with Shopify, the manager’s instruction remains intact. The system recognizes the internal note as "protected local state" and does not overwrite it with the incoming customer data from Shopify [cite:source2].

- **Scenario: Accurate Production Viewing**
    - **User Intent:** A Worker views a task on the dashboard to see what special actions are required.
    - **Desired Experience:** The worker sees a clear "Worker Note" if one exists. If no internal note was provided, the field remains empty or shows a clear "No internal notes" state, rather than confusingly displaying the customer's general order note as a fallback [cite:source3, source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must prevent general item note updates from automatically propagating to internal-only administrative fields [cite:source1].
- **Requirement 2:** During external platform synchronization (e.g., Shopify), the system must prioritize the preservation of existing internal note fields over incoming remote data [cite:source2].
- **Requirement 3:** The interface must strictly map internal display fields (e.g., "Manager Note") to internal data sources, removing all fallbacks to customer-facing order notes [cite:source3, source5].
- **Requirement 4:** The system must support the ability to clear or edit internal notes without affecting the customer-facing note fields [cite:source1].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **No Schema Changes:** The solution must function entirely within the existing database structure; no new columns may be added to the orders or items tables [cite:source4].
- **Data Integrity:** Any defensive logic must ensure that if an internal note is updated, it does not inadvertently corrupt the surrounding JSON structure in the database.
- **UI Consistency:** The "Worker/Manager Note" labels must be used consistently across the dashboard, order details, and item details screens, following the same strict data source rules [cite:source5].
- **Scope Limitation:** This solution does not address the lack of physical data isolation in the database; it only addresses the logic-level behavior of the existing shared storage.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Updating a general item note in the admin panel does not change the content of the 'adminNote' field in the JSON record.
- [ ] A Shopify sync event that modifies an order does not empty or overwrite pre-existing 'adminNote' or 'sharedInstructions' fields.
- [ ] The mobile application's 'Worker Note' display shows empty when no internal note is present, even if a customer 'Order Note' exists.
- [ ] The 'Manager Note' display in the order details screen correctly shows internal-only data without falling back to customer-facing fields.
- [ ] All defensive merging logic passes unit tests simulating conflict scenarios between local internal notes and incoming external updates.

# Systemic Uppercase Canonicalization

## 1. Context & Objectives

- **Problem Statement:** The system fails to resolve order items because the database stores identifiers in lowercase or mixed-case while the synchronization engine and barcode scanners strictly utilize uppercase formats [cite:source1, source2]. This case-sensitivity in the database leads to failed lookups even when the ID is technically correct [cite:source3].
- **Business Goal:** Establish a reliable, immutable standard for data identifiers that ensures seamless interoperability between physical barcodes, the database, and the mobile application.
- **Hypothesis:** Standardizing all identifiers to uppercase at the storage level will eliminate lookup failures and simplify the codebase by removing the need for defensive runtime case-conversion [cite:source4].
- **Success Metrics:**
    - 100% match rate for valid barcode scans.
    - Zero instances of duplicate IDs differing only by case in the database.
    - Significant reduction in maintenance overhead by deprecating redundant normalization helpers [cite:source5].

---

## 2. User Scenarios

- **Scenario: High-Volume Warehouse Scanning**
    - **User Intent:** A warehouse operator needs to scan hundreds of items quickly to confirm order fulfillment.
    - **Desired Experience:** Every scan results in an immediate match. Because the barcode (uppercase) matches the database (now uppercase), there is no delay or 'Item Not Found' error caused by the system's internal casing logic [cite:source2].

- **Scenario: Order Data Ingestion**
    - **User Intent:** An administrator imports new orders from an external platform (e.g., Shopify).
    - **Desired Experience:** Regardless of how the ID is formatted in the source file, the system automatically cleans the data—stripping prefixes and converting to uppercase—before it is saved [cite:source6]. This ensures the data is ready for the mobile sync engine immediately upon creation.

- **Scenario: Cross-Platform Data Consistency**
    - **User Intent:** A manager views an order on the web dashboard while a picker views it on a mobile device.
    - **Desired Experience:** Both users see the exact same identifier format. There is no confusion caused by the web app showing lowercase IDs while the mobile app expects uppercase, ensuring a single source of truth across the organization [cite:source5].

---

## 3. Functional Requirements

- **Requirement 1: Database Migration:** All existing `order_id` and item identifier fields in the production database must be migrated to a canonical uppercase format [cite:source3].
- **Requirement 2: Centralized Identity Bridge:** Implement a single, unified utility for ID normalization that performs trimming, prefix stripping, and uppercase transformation [cite:source6]. All application modules must use this bridge for any ID-related operations [cite:source5].
- **Requirement 3: Write-Time Validation:** The system must enforce uppercase canonicalization at the point of data entry (API and ingestion layers) to prevent non-conforming data from entering the storage layer.
- **Requirement 4: Query Standardization:** All database queries must be updated to expect uppercase identifiers, allowing for simple exact-match logic rather than expensive case-insensitive searches [cite:source3].
- **Requirement 5: UI Store Alignment:** Update local state management to store and compare identifiers in the canonical uppercase format, removing conflicting lowercase comparison logic [cite:source4].

---

## 4. Constraints & Guardrails

- **Non-Destructive Migration:** The data migration process must include a backup phase to ensure no IDs are lost or incorrectly altered during the transition to uppercase.
- **External ID Preservation:** While internal IDs are canonicalized, any links to external source URLs (e.g., Shopify admin links) must remain intact and functional.
- **No Runtime Overhead:** The solution must prioritize storage-level normalization to avoid the performance costs of performing case-conversion during every search or filter operation.
- **Scope Exclusion:** This initiative does not cover the normalization of non-identifier text fields (e.g., customer names or item descriptions).

---

## 5. Acceptance Criteria

- [ ] All existing records in the `order_items` and related tables have been successfully converted to uppercase.
- [ ] New orders created via the ingestion engine are automatically stored in uppercase regardless of input format.
- [ ] Barcode scans on mobile devices resolve correctly without requiring manual case-transformation at the query site [cite:source2].
- [ ] Redundant normalization utilities in the web-admin and mobile app have been removed and replaced by the centralized bridge [cite:source5].
- [ ] The system no longer uses `.toLowerCase()` for identifier comparisons in the front-end state management [cite:source4].

# Centralized ID Normalization Utility (IdentityBridge)

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The system currently fails to resolve order items because the sync engine forces IDs to uppercase [cite:source1] while the database requires exact case-sensitive matches [cite:source2, source3]. This mismatch is exacerbated by fragmented utility logic across different platforms [cite:source4].
- **Business Goal:** Ensure warehouse operations are never interrupted by ID resolution failures during scanning or syncing.
- **Hypothesis:** By centralizing ID transformation into a single "IdentityBridge," we can ensure that the application always presents the correct casing to the database, regardless of how the ID was scanned or stored [cite:source4, source8].
- **Success Metrics:**
    - 100% match rate for valid IDs between the mobile scanner and the backend database.
    - Elimination of duplicate ID normalization helpers across the codebase.
    - Zero reports of "Order Not Found" errors caused by casing mismatches.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Mobile Scanning Workflow**
    - **User Intent:** A warehouse operator scans a physical barcode to process an order.
    - **Desired Experience:** Even though the barcode contains uppercase characters and Shopify prefixes [cite:source7], the app correctly identifies the order in the database (which stores IDs in lowercase) without the user having to manually re-type or correct the scan. The transition from physical scan to digital record is seamless.

- **Scenario: Web Admin Order Lookups**
    - **User Intent:** An administrator searches for a specific order ID in the web portal to check sync status.
    - **Desired Experience:** The search utility automatically applies the same normalization rules as the mobile app [cite:source4]. Whether the admin pastes a raw ID from Shopify or a standardized ID from a report, the system resolves it correctly by bridging the input to the database-native format.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must provide a single, shared utility for all ID transformations used by both the mobile and web platforms [cite:source4].
- **Requirement 2:** The normalization logic must handle the stripping of specific platform prefixes (e.g., Shopify prefixes) and whitespace trimming [cite:source6].
- **Requirement 3:** The utility must provide a specific "Database-Ready" transformation that converts IDs to the casing required by the storage layer [cite:source2].
- **Requirement 4:** The utility must provide a "Display-Ready" transformation that maintains the uppercase format required for barcode consistency [cite:source7].
- **Requirement 5:** All database query sites must be updated to pass IDs through this centralized bridge before executing a search [cite:source3].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **No Data Migration:** This solution must not require altering existing records in the database; it must solve the problem at the application logic layer.
- **Barcode Integrity:** The uppercase standard for physical barcodes and barcode generation must be preserved to maintain compatibility with existing hardware [cite:source7].
- **Cross-Platform Parity:** Logic must be identical across Web and Mobile environments to prevent synchronization drift [cite:source4].
- **Performance:** Normalization must occur in memory and should not introduce measurable latency to the scanning or search workflows.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A single, unified identity utility is created and used across all application modules.
- [ ] Unit tests confirm that input variants (lowercase, uppercase, prefixed) all resolve to the same database-compliant string.
- [ ] All legacy, fragmented normalization helpers in the web-admin and mobile app are removed [cite:source4].
- [ ] Mobile scanning successfully resolves items when the database contains lowercase IDs and the scanner provides uppercase IDs [cite:source1, source2].
- [ ] Error handling is implemented for cases where an ID cannot be normalized (e.g., invalid characters).

# Query-Time Case Normalization

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The application's sync engine fails to retrieve order items because it queries the database using uppercase IDs generated by internal logic, whereas the underlying database stores these IDs in lowercase [cite:source1, source2]. This case-sensitivity mismatch results in "not found" errors for valid orders [cite:source3].
- **Business Goal:** Restore the reliability of the order synchronization process by ensuring that query parameters always match the database's expected format.
- **Hypothesis:** By implementing a query-time normalization shim that converts search tokens to lowercase just before they hit the database, we can fix order resolution without the risk of migrating existing data or breaking the barcode ecosystem [cite:source4].
- **Success Metrics:**
    - Zero failed order lookups caused by case-sensitivity mismatches in production logs.
    - 100% parity between scanned barcode IDs (uppercase) and database record resolution.
    - No regression in barcode scanning speed or performance.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Scanning a Physical Order Barcode**
    - **User Intent:** A warehouse operator scans a physical barcode label (which uses uppercase formatting) to pull up order details.
    - **Desired Experience:** The app reads the uppercase ID from the barcode, transparently converts the query parameter to match the database's lowercase storage, and immediately displays the correct order information without requiring a manual retry [cite:source4, source5].
- **Scenario: Background Order Synchronization**
    - **User Intent:** The system automatically refreshes the active database to ensure order item statuses are up to date.
    - **Desired Experience:** The sync engine processes its internal list of canonical uppercase IDs and successfully retrieves the corresponding records from the backend, ensuring the local store remains accurate and synchronized [cite:source1].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must automatically normalize all order-related query parameters to lowercase immediately prior to database execution.
- **Requirement 2:** The normalization must be restricted to the database query layer to preserve the uppercase format required for physical barcode generation and internal canonical logic [cite:source4].
- **Requirement 3:** The solution must handle both manual search inputs and automated sync engine queries.
- **Requirement 4:** The query logic must continue to use high-performance exact-match filters rather than switching to computationally expensive case-insensitive pattern matching [cite:source3].

---

## 4. Constraints & Guardrails
- **Data Integrity:** This solution must not modify or migrate any existing data within the production database.
- **Scope Limitation:** This is a targeted patch for query-site logic; it does not include a global refactor of ID utilities across the entire codebase (see sibling options for broader architectural changes).
- **Performance:** The lowercase transformation must introduce negligible latency (under 5ms) to the query lifecycle.
- **Transparency:** The transformation should be invisible to the end user; the UI should still reflect the scanned format or the user's input format.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Scanned barcodes containing uppercase alphanumeric characters successfully return matching records from the database.
- [ ] Manual ID entry is case-agnostic (users can type in any case and still find the record).
- [ ] The automated sync engine can refresh records for IDs that are stored in lowercase in the database but managed as uppercase in the app [cite:source1, source2].
- [ ] Error logs no longer show zero-result queries for IDs that are known to exist in a different case [cite:source3].
- [ ] Physical barcode generation remains in uppercase to ensure compatibility with existing hardware [cite:source4].

# Shared Domain & Reliable Local-First Persistence

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current manufacturing workflow relies on a volatile in-memory mock system that defaults to local-only mode, leading to "successful" UI feedback for actions that are never actually persisted to the database [cite:source1, source5]. Furthermore, critical business logic like workflow transitions is duplicated across the stack, creating maintenance debt and potential logic drift [cite:source3].
- **Business Goal:** Ensure 100% data integrity for floor manufacturing operations while maintaining the high-speed responsiveness of the existing mock-based UI [cite:source2].
- **Hypothesis:** Implementing a shared domain library and a durable local-first persistence engine will eliminate data loss incidents and reduce the effort required to update manufacturing workflows by 50%.
- **Success Metrics:**
    - **Zero Data Loss:** 100% of manufacturing actions performed offline or in "local mode" eventually synchronize with the Supabase dashboard [cite:source5].
    - **Logic Parity:** 0 instances of workflow rules (e.g., allowed transitions) being defined in multiple locations [cite:source3].
    - **Sync Latency:** Background synchronization completes within 5 seconds of the device re-establishing a network connection.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The Offline Manufacturer**
    - **User Intent:** A manufacturing lead needs to record item completions in a warehouse zone with intermittent Wi-Fi.
    - **Desired Experience:** The lead performs scans and state changes. The app responds instantly [cite:source2], providing immediate feedback that the work is "recorded locally." Even if the app is closed or the battery dies, the data remains safe. Once they return to a Wi-Fi zone, the system silently pushes the updates to the central dashboard without requiring manual intervention [cite:source5].

- **Scenario: The Workflow Update**
    - **User Intent:** An operations manager needs to add a new "Quality Inspection" step to the manufacturing workflow.
    - **Desired Experience:** The manager updates the workflow definition in a single shared configuration. Immediately, both the web-admin dashboard and the mobile manufacturing app enforce this new rule [cite:source3]. There is no period where the mobile app allows transitions that the server rejects, as they share the same underlying logic engine.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must utilize a shared domain library for all manufacturing business logic, including state transitions and item validation rules [cite:source3].
- **Requirement 2:** Data changes must be written to a durable local storage engine immediately upon user action, replacing the current volatile in-memory database [cite:source2].
- **Requirement 3:** The application must maintain a "sync queue" that automatically attempts to reconcile local changes with the remote server whenever a network connection is detected [cite:source5].
- **Requirement 4:** The user interface must provide a clear status indicator showing if the device is currently "Synced" or has "Pending Changes."
- **Requirement 5:** The system must automatically resolve conflicts using a "last-write-wins" strategy unless a significant data discrepancy is detected.
- **Requirement 6:** The default application state should prioritize persistent storage over temporary mock states, regardless of environment variable configurations [cite:source4].

---

## 4. Constraints & Guardrails
- **Performance:** Local write operations must be completed in under 100ms to maintain the "instant" feel of the current mock system [cite:source2].
- **Platform Agnostic:** The shared domain library must be compatible with both mobile and web environments without platform-specific modifications.
- **Data Privacy:** Local storage must be encrypted or restricted to the application's private sandbox to prevent unauthorized data access.
- **Out of Scope:** This initiative does not include a full migration to a specific third-party offline-first database (e.g., Realm or WatermelonDB), focusing instead on a custom sync layer for the existing architecture.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] All `ALLOWED_TRANSITIONS` and manufacturing workflow rules are imported from a single shared package [cite:source3].
- [ ] Manufacturing actions performed while the device is in Airplane Mode survive a full application force-close and restart [cite:source5].
- [ ] The dashboard reflects updates made on mobile within 10 seconds of the mobile device regaining network access.
- [ ] The application no longer defaults to a "local-only" mode that discards data on refresh or session end [cite:source1, source4].
- [ ] UI indicators correctly transition from "Unsynced" to "Synced" status during a background reconciliation.
- [ ] Error handling is implemented for failed sync attempts, with a retry mechanism that does not block the user from continuing work.

# Unified API Architecture

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current architecture uses a client-side mock adapter that intercepts network requests, leading to scenarios where manufacturing updates are saved to local memory but never reach the database [cite:source1, source5]. This results in data inconsistency and "silent" failures where work performed on-device is lost [cite:source2].
- **Business Goal:** Ensure 100% data integrity for manufacturing operations by standardizing on a single server-side source of truth.
- **Hypothesis:** By retiring the client-side mock system and unifying business logic on the server, we will eliminate logic duplication and prevent accidental data loss caused by environment misconfiguration [cite:source3, source5].
- **Success Metrics:**
    - 0% discrepancy between manufacturing actions performed in the app and records in the central database.
    - 100% removal of manufacturing state transition logic from the client-side mock files [cite:source3].
    - Reduction in developer support tickets related to "missing data" in development environments.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Production Manufacturing Update**
    - **User Intent:** An operator updates the status of a production item in the factory.
    - **Desired Experience:** The app transmits the update immediately to the server. The server validates the transition against central business rules and commits it to the database [cite:source4]. The operator receives a confirmation only after the server confirms persistence, ensuring no data is lost if the environment was misconfigured.
- **Scenario: Development & Testing**
    - **User Intent:** A developer tests a new workflow transition without polluting production data.
    - **Desired Experience:** The app connects to a development server. The server, rather than the app's local memory, provides mock data and handles the logic [cite:source4]. The developer experiences the exact same network flow as production, ensuring that "it works on my machine" translates accurately to the live environment.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must route all manufacturing mutations through the standardized HTTP API, regardless of whether the environment is development or production [cite:source4, source5].
- **Requirement 2:** The application must remove all client-side interception of API calls (mock adapters) to ensure the network layer is never bypassed [cite:source1].
- **Requirement 3:** All business rules, such as allowed workflow state transitions, must be executed exclusively on the server [cite:source3].
- **Requirement 4:** The server must support a "mock mode" toggle that allows it to use non-persistent or sandboxed data while still exercising the real API logic.
- **Requirement 5:** The client must display a clear error if the network is unavailable, rather than falling back to a silent local-only state [cite:source2].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **No Local Persistence:** This solution explicitly excludes local-first background syncing; all actions require an active server connection to be considered successful.
- **Latency Performance:** Server-side mock responses must return within 200ms to maintain the responsive feel of the previous local mock system.
- **Logic Migration:** Existing validation logic must be fully migrated to the server before the client-side mock code is removed to avoid feature regression [cite:source3].
- **API Compatibility:** The server-side API must support all existing manufacturing workflows currently simulated in the mock system [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The client-side mock adapter is fully removed from the application initialization flow [cite:source1].
- [ ] All manufacturing state transitions are validated by the server-side API [cite:source3, source4].
- [ ] Data updated in the mobile app is immediately visible in the administrative dashboard in all environment modes [cite:source5].
- [ ] The application fails gracefully with a network error message if the server is unreachable, instead of continuing in a local-only state.
- [ ] Business logic code for manufacturing workflows is no longer duplicated in client-side testing files [cite:source3].

# Hardened Environment Safety

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The system currently defaults to a local mock mode that does not persist data to the database, leading to scenarios where manufacturing actions appear successful but are silently lost [cite:source4].
- **Business Goal:** Ensure data integrity by making remote persistence the primary and default operating state for all environments.
- **Hypothesis:** By flipping the default connectivity logic and adding prominent UI indicators, we will eliminate accidental usage of the mock adapter and the resulting data inconsistencies [cite:source1].
- **Success Metrics:**
    - 100% of manufacturing actions in standard development/staging setups reach the Supabase database by default.
    - 0 instances of developers or testers mistaking mock data for persisted production data.
    - Positive feedback from the engineering team on the clarity of the environment state.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Default Developer Onboarding**
    - **User Intent:** A new developer clones the repository and starts the application to test a manufacturing workflow.
    - **Desired Experience:** The application immediately attempts to connect to the remote API. If no credentials or URL are provided, the app prompts for configuration rather than silently enabling mock mode and discarding the developer's test data [cite:source1, source3].

- **Scenario: Intentional Mock Testing**
    - **User Intent:** A tester needs to verify a UI transition using a specific seed data set without affecting the live database.
    - **Desired Experience:** The tester explicitly enables "Mock Mode" via a configuration flag. Upon login, a prominent yellow banner or status badge appears at the top of the interface stating "MOCK MODE: Data will not be saved." This provides continuous context that their actions are non-persistent [cite:source2].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The application must default to Remote API connectivity if no environment flags are explicitly set to 'mock' [cite:source4].
- **Requirement 2:** The system must show a persistent, non-dismissible UI indicator (e.g., a header banner) whenever the mock adapter is active [cite:source2].
- **Requirement 3:** All manufacturing confirmation screens must display a "Non-Persistent" warning if mock mode is detected to prevent users from believing an action is final [cite:source3].
- **Requirement 4:** The application must provide a clear error state or "Configuration Required" screen if the remote API is unreachable and mock mode has not been explicitly requested, instead of falling back to local memory [cite:source1].

---

## 4. Constraints & Guardrails
- **Preserve Mock Utility:** The existing mock infrastructure and seed data must remain available for automated testing and isolated UI development; it simply must not be the default state.
- **No Backend Changes:** This solution is restricted to the client-side configuration and UI layer; it does not involve refactoring the shared logic between mock and real services (covered by alternative architecture proposals).
- **Zero Performance Impact:** The environment check and UI banner must not introduce any measurable latency to the application startup or interaction cycles.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The application fails to boot or shows a clear "Network Error" when the API URL is missing, rather than defaulting to local mocks.
- [ ] A "MOCK MODE" banner is clearly visible on every screen when the mock adapter is initialized.
- [ ] The manufacturing workflow successfully persists data to the remote database in the default configuration without manual flag setting.
- [ ] Explicitly setting the environment to 'mock' still enables the local memory database and seed data for valid testing scenarios.
- [ ] There is no "silent" transition between remote and mock modes during a single session if connectivity is lost.

# Global Versioned Cache Manager

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users frequently see outdated information on the dashboard after making changes on individual order pages because the application lacks a unified strategy for data invalidation [cite:source1, source5].
- **Business Goal:** Minimize operational errors and user confusion by ensuring that order statuses and financial totals are consistent across all views in the admin application.
- **Hypothesis:** By implementing a formal global versioning framework in shared browser storage, we can trigger precise, immediate data refreshes across all pages and tabs without relying on fragile network broadcasts or long-interval polling [cite:source4, source5].
- **Success Metrics:**
    - Zero reports of "stale data" on the dashboard following order updates.
    - Reduction of the dashboard's background polling interval from 60 seconds to a purely fail-safe 5-minute interval [cite:source5].
    - Data synchronization latency across browser tabs reduced to <500ms.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Immediate Dashboard Update after Action**
    - **User Intent:** An admin updates an order status from "Pending" to "Shipped" on the detail page and expects the dashboard to reflect this change immediately upon return.
    - **Desired Experience:** When the user navigates back to the dashboard, the system detects that the global "state version" has increased. The dashboard automatically refreshes its cache in the background, showing the "Shipped" status without the user needing to manually refresh or wait for the 60-second poll [cite:source2].

- **Scenario: Cross-Tab Consistency**
    - **User Intent:** An admin has the main dashboard open in one tab and multiple order details open in other tabs for high-volume processing.
    - **Desired Experience:** As the admin saves changes in an order detail tab, the main dashboard tab receives a storage-level signal. It invalidates only the relevant portions of its cache, ensuring that the aggregate totals and order lists are updated in real-time across all open tabs [cite:source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must maintain a monotonically increasing "Global State Version" in shared browser storage [cite:source4].
- **Requirement 2:** Every write operation on an order or item must increment this global version and update the local data version simultaneously.
- **Requirement 3:** Pages must perform a "version check" during lifecycle events (mount, window focus) to compare the current page data version against the global version [cite:source2].
- **Requirement 4:** The framework must utilize browser storage events to notify all active tabs when the global version has changed.
- **Requirement 5:** The solution must unify the storage strategy, moving away from the current conflict where some pages use persistent storage while others use ephemeral storage [cite:source1].
- **Requirement 6:** The dashboard's pre-population of detail pages must include the current version tag to ensure the detail page knows exactly how fresh its initial data is [cite:source3].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Storage Limits:** Versioning metadata must be lightweight to avoid exceeding the 5MB localStorage limit [cite:source4].
- **Performance:** Version checks must be non-blocking and occur without causing visible layout shifts unless data has actually changed.
- **Conflict Resolution:** If multiple updates occur simultaneously, the system must ensure the version number increments correctly (last-write-wins is acceptable for the version number).
- **Scope Exclusion:** This framework is for client-side synchronization and does not replace server-side validation or database integrity checks.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The global version increments immediately upon any PATCH or POST update to order data.
- [ ] Navigating from an Order Detail page back to the Dashboard results in an immediate revalidation of data if the version has changed [cite:source1].
- [ ] Opening the app in a second tab reflects the same data version as the first tab.
- [ ] The 60-second fallback polling is no longer the primary driver for data freshness [cite:source5].
- [ ] Cache invalidation triggers successfully even if the browser's real-time socket connection is temporarily interrupted.
- [ ] No PII or sensitive order details are stored in the versioning metadata; it remains a simple numeric or timestamp-based counter.

# Cross-Page Storage Synchronization

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The admin dashboard remains stale after order updates because it uses persistent storage (localStorage) while order detail pages use ephemeral storage (sessionStorage) [cite:source1]. This discrepancy, combined with a reliance on network-based signals that can be missed or delayed, forces users to wait up to 60 seconds for a fallback refresh [cite:source4].
- **Business Goal:** Improve operational efficiency and data trust by ensuring the admin team always sees the most current order status across the entire application interface.
- **Hypothesis:** By unifying the caching mechanism into a single storage type and using native browser storage events to broadcast updates, we can eliminate the stale data gap without the overhead of a full global state management library [cite:source2].
- **Success Metrics:**
    - **Zero-Latency Updates:** Dashboard reflects order changes within 500ms of a modification on a detail page.
    - **Consistent State:** 100% parity between data stored in the dashboard view and the order detail view [cite:source5].
    - **Reduced Polling Dependency:** The dashboard no longer relies on the 60-second poll for basic data consistency [cite:source4].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Status Management**
    - **User Intent:** An admin processes an order by moving it from "Pending" to "Ready" on the Order Detail page.
    - **Desired Experience:** After clicking save on the order detail, the user navigates back to the dashboard. The dashboard should instantly display the order in the "Ready" column without a loading spinner or manual refresh, because the storage update was synchronized the moment the save occurred [cite:source1, source5].

- **Scenario: Multi-Tab Monitoring**
    - **User Intent:** A manager keeps the dashboard open on one monitor to track throughput while a teammate processes individual orders on another screen or tab.
    - **Desired Experience:** As the teammate updates order statuses, the manager's dashboard tab should automatically update its counts and lists in real-time. This synchronization should leverage the browser's ability to communicate storage changes between tabs, bypassing the need for server-sent signals to travel across the network [cite:source1, source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** Converge all caching mechanisms for orders and the dashboard into a unified storage type that persists across browser sessions and tabs [cite:source1].
- **Requirement 2:** Implement a listener for browser-native storage change events that triggers a data revalidation whenever an order is modified in a different context [cite:source3].
- **Requirement 3:** Ensure that when the dashboard pre-populates the cache for an order detail page, it uses the same unified storage format to maintain a single source of truth [cite:source5, source1].
- **Requirement 4:** The dashboard must prioritize local storage events over the 60-second polling fallback for immediate UI updates [cite:source4].
- **Requirement 5:** Maintain the existing debounced refresh logic to prevent multiple rapid storage updates from causing UI flickering or excessive re-rendering [cite:source3].

---

## 4. Constraints & Guardrails

- **Storage Limits:** The solution must stay within the standard 5MB browser localStorage limit, purging old order data periodically to prevent overflow [cite:source2].
- **No Global State Library:** The solution must achieve synchronization using browser-native APIs and the existing storage-based persistence pattern rather than introducing a new state management framework [cite:source2].
- **Network Resilience:** While storage sync handles local tab communication, it must not interfere with existing server-side signals used for multi-user synchronization.
- **Data Privacy:** Cached order data must be cleared upon user logout to prevent unauthorized access in shared environments.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard and order detail pages utilize the same storage key and storage type (localStorage) [cite:source1].
- [ ] Updating an order status in Tab A causes the Dashboard in Tab B to refresh its view immediately without a manual refresh.
- [ ] The dashboard successfully revalidates its state in less than 500ms after a storage change is detected [cite:source3].
- [ ] Navigation from the dashboard to an order detail page continues to use cached data for instant loading [cite:source5].
- [ ] The 60-second polling fallback remains functional but is no longer the primary driver for cross-page consistency [cite:source4].

# Signal Alignment & Dashboard Revalidation

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users currently see outdated order information on the main dashboard after making changes on individual order pages [cite:source2]. This inconsistency persists until a manual refresh occurs or a 60-second fallback timer expires [cite:source6].
- **Business Goal:** Ensure data integrity across the core admin workflow to prevent operational errors caused by stale status information.
- **Hypothesis:** By aligning server-side broadcast triggers with order update actions and adding lifecycle-based revalidation, we can eliminate the stale data window without implementing a complex global state framework.
- **Success Metrics:**
    - Reduction in the average time-to-sync from 60 seconds to under 1.5 seconds.
    - 0% reported instances of "stale data" complaints from admin users regarding order status.
    - Successful dashboard refresh on 100% of navigations back from an order detail page.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Status Update**
    - **User Intent:** An administrator needs to process a high-priority order and immediately see the updated dashboard capacity.
    - **Desired Experience:** The user clicks into an order, updates its status to "Processed," and navigates back to the dashboard. The dashboard automatically displays the updated status and revised totals without the user needing to click a manual refresh button [cite:source2, source3].

- **Scenario: Multi-Tab Coordination**
    - **User Intent:** A user keeps the dashboard open in one browser tab while processing specific orders in another.
    - **Desired Experience:** When an order is saved in Tab B, Tab A (the dashboard) receives a background signal and updates its visual state immediately [cite:source5, source1]. This prevents the user from working with an outdated view of the kitchen or delivery queue.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** Every successful order modification (status change, item edit, or cancellation) must trigger a system-wide data refresh signal [cite:source2, source3].
- **Requirement 2:** The dashboard must maintain a continuous listener for real-time update signals while the application is active [cite:source1, source5].
- **Requirement 3:** The dashboard must execute a "freshness check" whenever it gains focus or a user navigates back to it, ensuring it isn't displaying cached data from a previous session [cite:source4, source6].
- **Requirement 4:** Data refreshes must be debounced to ensure that multiple rapid changes to a single order do not result in UI jitter or excessive network traffic [cite:source1].
- **Requirement 5:** The system must continue to provide a 60-second polling fallback as a secondary safety net for environments with unstable real-time connections [cite:source6].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Communication Method:** The solution must utilize the existing real-time broadcast infrastructure rather than introducing a new communication protocol [cite:source5].
- **No State Migration:** This project must not move existing session-based order storage into persistent local storage, as that is handled by alternative architectural proposals [cite:source4].
- **Performance:** Revalidation checks triggered on page focus must not block the user interface or introduce perceptible lag (max delay of 500ms for the check to initiate).
- **Scope Exclusion:** This initiative does not include implementing a global Redux or Zustand state manager; it focuses purely on signal-based synchronization.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Updating an order's status triggers the 'refresh' signal across all active admin sessions.
- [ ] The dashboard successfully updates its displayed data within 1 second of receiving a refresh signal.
- [ ] Navigating from a detail page back to the dashboard via the browser's "Back" button triggers a revalidation check.
- [ ] Returning to a hibernated dashboard tab triggers an automatic refresh to clear stale cached data.
- [ ] Rapid-fire updates (e.g., changing three items in 2 seconds) result in a single consolidated dashboard refresh rather than three separate loads.
- [ ] Real-time signal failures gracefully fallback to the 60-second polling interval without user intervention.

# Unified UI Responsiveness Layer

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The order detail page feels slow because it waits for API confirmation before updating the UI, unlike the dashboard which uses optimistic updates [cite:source1]. Furthermore, current detail page updates only modify top-level statuses, leaving nested item data out of sync [cite:source3].
- **Business Goal:** Improve operational efficiency and user satisfaction by making the order management interface feel instantaneous and reliable across all views.
- **Hypothesis:** Centralizing the state-patching logic into a shared utility will ensure consistent UI behavior, eliminate "jumpy" interface transitions, and reduce the effort required to implement responsive actions in the future [cite:source2].
- **Success Metrics:**
    - Zero perceived delay between clicking "Confirm Order" and the UI reflecting the status change.
    - 100% parity between dashboard and detail page state mutation logic.
    - Elimination of "Confirm Order" button flickering during state transitions [cite:source4].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Rapid Order Confirmation**
    - **User Intent:** An operator needs to confirm multiple orders quickly from the detail view to keep up with high volume.
    - **Desired Experience:** Upon clicking "Confirm," the order status and all associated item stages update immediately to the next logical state [cite:source3]. The user sees a clear "Processing" or "Confirmed" transition without the button simply vanishing or the page freezing while waiting for the server [cite:source4].

- **Scenario: Consistent Multi-View Management**
    - **User Intent:** A user starts an update on the dashboard and then navigates to the detail page to finish it.
    - **Desired Experience:** The user experiences the same "snappy" responsiveness on both pages because they share the same underlying logic [cite:source2]. Any manual edits to item fields feel instant thanks to standardized draft state handling [cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must provide a unified utility that allows any view to apply "optimistic patches" to order data before an API call completes [cite:source2].
- **Requirement 2:** Optimistic updates must support deep-syncing, ensuring that when an order status changes, related nested properties (like item production stages) update simultaneously [cite:source3].
- **Requirement 3:** The UI must support a "Transition State" for action buttons. Buttons should reflect an active request (e.g., loading spinner or disabled state) rather than disappearing immediately based on the new optimistic status [cite:source4].
- **Requirement 4:** The utility must handle API failures by rolling back the optimistic UI state to the last known-good server state.
- **Requirement 5:** Incorporate the "Draft State" pattern for text and selection inputs to ensure immediate visual feedback for all user edits [cite:source5].

---

## 4. Constraints & Guardrails
- **Architectural Constraint:** The solution must work within the existing manual state management framework; introducing external state management libraries (e.g., React Query) is prohibited [cite:source6].
- **UX Guardrail:** User actions must never lead to an "incognito" failure where the UI says one thing but the server says another without a clear error message.
- **Performance:** Applying an optimistic patch should occur in under 50ms to ensure the UI feels instantaneous.
- **Scope:** This initiative focuses on order and item mutations; general app settings or user profile mutations are out of scope.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The order detail page reflects status changes immediately upon user interaction.
- [ ] Nested items in the detail page table update their production stages optimistically when the parent order is confirmed [cite:source3].
- [ ] The "Confirm Order" button remains visible in a loading or disabled state until the API request resolves [cite:source4].
- [ ] The dashboard and detail pages share the exact same logic for applying order updates [cite:source2].
- [ ] Any failure in the background API request triggers a UI rollback and an error notification to the user.
- [ ] Input fields on the detail page use draft states to eliminate typing lag or selection delays [cite:source5].

# Dashboard Pattern Parity

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The order detail page currently feels slow and disconnected because it waits for server confirmation before updating the UI, or provides only partial updates that leave the item table in an outdated state [cite:source1, source2].
- **Business Goal:** Increase operational speed and reduce user frustration by providing a responsive, "instant-feel" interface that mirrors the performance of the main order dashboard [cite:source1, source4].
- **Hypothesis:** Adopting the dashboard's optimistic patching and draft state patterns will eliminate perceived latency and prevent users from re-triggering actions due to missing feedback [cite:source5, source6].
- **Success Metrics:**
    - Zero lag reported during order confirmation or item routing actions.
    - 100% consistency in UI behavior between the Dashboard list and Order Detail view.
    - Elimination of UI "pops" where item statuses jump back and forth during server sync.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Confirming a Complex Order**
    - **User Intent:** The administrator needs to move an entire order to the next stage quickly.
    - **Desired Experience:** Upon clicking "Confirm," the order status and every individual line item in the table update to the new stage immediately [cite:source2]. Instead of the button just disappearing, it shows a brief "Confirmed" state while the server sync happens in the background [cite:source3].

- **Scenario: Adjusting Item Routing**
    - **User Intent:** The user needs to change the processing stage or destination for a specific item within an order.
    - **Desired Experience:** As soon as a new value is selected from a dropdown or typed into a field, the UI reflects that change instantly as a "draft" state [cite:source5]. The user can move on to the next item without waiting for a loading spinner or a page refresh.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** Implement deep optimistic patching where top-level order changes (like status updates) are immediately reflected in all nested item views and tables [cite:source2, source4].
- **Requirement 2:** Adopt a draft-state model for all editable inputs (selects, text fields), ensuring UI elements are bound to local state for immediate feedback [cite:source5].
- **Requirement 3:** Ensure action buttons (Confirm, Route, Edit) persist with active loading or success indicators until the server operation is fully reconciled [cite:source3].
- **Requirement 4:** Implement manual state reconciliation that merges server responses back into the local state without resetting the entire page view [cite:source4, source6].
- **Requirement 5:** Provide clear visual cues when the UI is in a "draft" or "syncing" state to manage user expectations during rare high-latency periods.

---

## 4. Constraints & Guardrails
- **Manual State Management:** All updates must be implemented using existing manual state patterns; the introduction of external state management libraries (e.g., React Query, SWR) is out of scope [cite:source6].
- **UI Parity:** The visual indicators for loading and draft states must match the styling already established in the Dashboard [cite:source4, source5].
- **Conflict Resolution:** If a server request fails, the UI must gracefully roll back the optimistic change and present a clear error message.
- **No Global Refactoring:** This initiative is focused on the Order Detail experience; creating a unified mutation utility across the entire app is considered a separate architectural effort.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Clicking "Confirm Order" immediately updates the order status label and all item stage labels in the table [cite:source2].
- [ ] The "Confirm Order" button displays a "Success" or "Processing" state rather than disappearing instantly [cite:source3].
- [ ] Selecting a value from an item-level dropdown reflects the change in the UI in <100ms [cite:source5].
- [ ] The UI does not "flicker" or reset scroll position when the background server response is received [cite:source4].
- [ ] Error states are displayed correctly if an optimistic update fails to persist to the server.

# Targeted UX Feedback Patch

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The order detail page feels unresponsive because the items table lags behind the order status during confirmation, and the primary action button disappears before the request completes [cite:source1, source2].
- **Business Goal:** Improve the perceived speed and reliability of the admin interface, ensuring staff feel confident that their actions are being processed immediately [cite:source4].
- **Hypothesis:** By implementing deep optimistic updates and maintaining button feedback, we can eliminate the perceived "wait time" for the most critical action on the detail page.
- **Success Metrics:**
    - Zero reported instances of users double-clicking or refreshing the page because they "thought it didn't work."
    - UI updates for all item stages occur in under 100ms from the point of interaction.
    - Positive feedback from operations staff regarding the "snappiness" of the order confirmation flow.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Confirming a Complex Order**
    - **User Intent:** An administrator needs to move an order with 20+ line items to the next stage of fulfillment.
    - **Desired Experience:** Upon clicking "Confirm Order," the user sees the order status change to "Confirmed" and every item in the table immediately switches to the new fulfillment stage [cite:source1]. They see a clear "Confirming..." indicator on the button so they know the system is working, rather than the button simply vanishing and leaving them to guess if the action was registered [cite:source2].

- **Scenario: Handling a Network Interruption**
    - **User Intent:** Ensure the UI doesn't display incorrect data if a confirmation fails.
    - **Desired Experience:** The UI optimistically updates to the new state. If the server request fails, the system should gracefully revert the item stages and order status to their previous values and notify the user, rather than leaving the interface in a "desynchronized" state compared to the database [cite:source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must perform a deep optimistic update that synchronizes both the order-level status and the individual stages of all associated line items [cite:source1].
- **Requirement 2:** The "Confirm Order" action must maintain a visual presence (e.g., a disabled or loading state) until the server responds, ensuring the user has constant feedback [cite:source2].
- **Requirement 3:** The UI must maintain internal consistency between the order status and item stages during the pending state of the API request [cite:source3].
- **Requirement 4:** Error handling must include a rollback mechanism that reverts the optimistic state to the last known-good server state if the request fails.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Manual State Management:** The solution must be implemented using existing manual state patterns, as the application does not currently support high-level data-fetching libraries [cite:source5].
- **Scoped Impact:** This patch is strictly limited to the "Confirm Order" action; it does not extend to general order edits or line-item adjustments (which are covered by broader architectural proposals).
- **Performance:** Optimistic updates must not block the main thread or cause visible layout shifts in the items table.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Clicking "Confirm Order" instantly updates the order status label in the header.
- [ ] Clicking "Confirm Order" instantly updates the "Stage" column for all items in the order table [cite:source1].
- [ ] The confirmation button remains visible but in a non-interactive "Processing" or "Loading" state until the API returns [cite:source2].
- [ ] If the API request fails, the UI reverts all item stages and the order status to their original values without requiring a page refresh.
- [ ] No full-page "loading spinner" is triggered for the optimistic phase of the update [cite:source3].

# Robust Manifest Generation

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users currently export shipment manifests that only contain order numbers [cite:source2], forcing them to manually cross-reference the dashboard UI to identify which orders are actually ready for shipment [cite:source6].
- **Business Goal:** Improve operational efficiency in the warehouse by providing a "source of truth" export that includes readiness status and item-level metadata.
- **Hypothesis:** Adopting a robust, flattened data pattern for exports will reduce shipment preparation time and eliminate data entry errors caused by manual status lookups.
- **Success Metrics:**
    - 100% parity between the "Status" shown in the Dashboard UI and the exported Excel manifest [cite:source3].
    - Successful migration of shipment logic from the dashboard page to shared system utilities [cite:source1, source4].
    - Export tool supports high-volume datasets using the standardized flattening pattern [cite:source5].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: High-Volume Manifest Preparation**
    - **User Intent:** A warehouse manager needs to generate a loading manifest for a carrier containing 50+ shipments.
    - **Desired Experience:** The manager triggers the export and receives a structured file where each row clearly indicates whether a shipment is "Complete" or "Partial" [cite:source3]. They can immediately filter out incomplete orders without returning to the web admin interface to check individual order statuses [cite:source6].

- **Scenario: Logistics Data Reconciliation**
    - **User Intent:** A logistics analyst needs to audit the number of items processed versus the total items ordered across a week of shipments.
    - **Desired Experience:** The exported file provides a robust set of columns including "Ready Count" and "Total Count" [cite:source3]. Because the data uses a flattened architecture [cite:source5], the analyst can perform pivot-table analysis directly on the export without manual data cleaning.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must export a multi-column manifest including Order Number, Shipment Status, Ready Item Count, and Total Item Count [cite:source3].
- **Requirement 2:** Export logic must utilize a flattened data model to ensure compatibility with high-volume data processing and external logistics tools [cite:source5].
- **Requirement 3:** Shipment status logic (Complete vs. Partial) must be unified so that the export and the UI dashboard always display identical information [cite:source3, source6].
- **Requirement 4:** The export functionality must be moved to a shared system utility to allow other modules (e.g., reports, vendor portals) to generate identical manifests [cite:source4].

---

## 4. Constraints & Guardrails
- **Performance:** The export generation must not block the user's ability to continue using the dashboard while the file is being prepared.
- **Data Privacy:** Exports must only include shipment-related metadata; no customer PII (Personal Identifiable Information) should be included unless explicitly required for the manifest.
- **Logic Reuse:** The implementation must refactor existing local UI logic rather than creating a duplicate set of status rules [cite:source4].
- **Format:** The output must remain in XLSX format to ensure compatibility with existing warehouse workflows [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The exported Excel file contains columns for "Status", "Ready Items", and "Total Items" in addition to the Order Number [cite:source3].
- [ ] The shipment status (e.g., "Complete" or "Partial") in the export matches the logic used in the Dashboard summary cards [cite:source3].
- [ ] Export logic is successfully extracted from the dashboard page and placed into a shared library utility [cite:source1, source4].
- [ ] The manifest correctly handles orders with zero items or cancelled items without crashing the export process.
- [ ] Large exports (100+ orders) generate successfully without browser timeouts or memory errors [cite:source5].

# Standardized Shipment Reporting

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current shipment Excel export is limited to a single column of order numbers [cite:source1]. Administrators must manually cross-reference the web dashboard to determine which orders are complete or partial, as this readiness data is available in the UI but missing from the export [cite:source2].
- **Business Goal:** Improve operational efficiency for warehouse and logistics teams by providing actionable shipment status data directly within exported reports.
- **Hypothesis:** Centralizing the shipment summary logic and enriching the export will eliminate the need for manual status lookups and reduce fulfillment errors [cite:source2, source3].
- **Success Metrics:**
    - 100% parity between the 'Shipment Status' displayed in the UI and the status provided in the Excel export.
    - Successful migration of local shipment helpers to a shared utility accessible by both UI and export modules [cite:source4].
    - Zero reports of status discrepancies between the dashboard and generated reports.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Batch Fulfillment Verification**
    - **User Intent:** A logistics manager wants to verify which orders in a specific batch are ready for pickup.
    - **Desired Experience:** The manager selects a group of orders on the dashboard and clicks export. The resulting Excel file contains not just the order numbers, but also a "Status" column showing "Complete" or "Partial" and a "Ready Items" column showing exactly how many items are prepared (e.g., "3/5"). This allows them to hand off a complete manifest to the carrier immediately [cite:source2].

- **Scenario: Discrepancy Auditing**
    - **User Intent:** An admin needs to identify why certain orders haven't shipped yet.
    - **Desired Experience:** The admin exports the daily shipment list. By sorting the new "Status" column, they can instantly isolate all "Partial" orders and see the specific item counts to determine which items are missing from inventory, rather than clicking into every order individually in the web interface [cite:source2].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The shipment Excel export must include a 'Shipment Status' column (e.g., Ready, Partial, Shipped) [cite:source2].
- **Requirement 2:** The export must include 'Ready Count' and 'Total Count' columns to reflect the fulfillment progress of each order [cite:source2].
- **Requirement 3:** The logic used to calculate shipment readiness must be shared between the web dashboard and the export tool to prevent data drift [cite:source3].
- **Requirement 4:** Status labels in the export must be human-readable and match the terminology used in the administrative dashboard [cite:source2].
- **Requirement 5:** The system must support exporting multiple enriched orders in a single batch without loss of data integrity [cite:source1].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Consistency:** The export must use the same underlying calculation for "Ready Count" that is currently displayed in the dashboard summary [cite:source2].
- **Performance:** The addition of readiness calculations must not increase the time to generate an export by more than 20% compared to the current single-column export.
- **File Format:** The output must remain in the standard .xlsx format to ensure compatibility with existing logistics tools [cite:source1].
- **Scope Limitation:** This initiative focuses on enriching the existing shipment export and does not include creating new manifest types or complex data flattening patterns.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The generated Excel file contains columns for 'Order Number', 'Status', 'Items Ready', and 'Total Items'.
- [ ] The 'Status' and 'Items Ready' values in the export exactly match the 'Shipment Summary' shown in the web admin dashboard for any given order [cite:source2].
- [ ] Readiness calculation logic is centralized in a shared utility module rather than residing solely within the dashboard page [cite:source3, source4].
- [ ] The export handles batches of 100+ orders without timing out or producing malformed files.
- [ ] UI labels such as "Complete" or "Partial" are exported as plain text strings in the status column.

# Quick Status Patch for Shipment Exports

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current shipment Excel export provides only order numbers, forcing administrative users to manually cross-reference the web dashboard to determine which shipments are ready for fulfillment [cite:source1].
- **Business Goal:** Increase operational efficiency for warehouse and logistics teams by providing readiness data in bulk export formats.
- **Hypothesis:** Adding the calculated shipment status to the export tool will reduce the time spent on manual data verification and decrease fulfillment errors.
- **Success Metrics:**
    - 100% of exported shipment files include a valid 'Status' column.
    - Reduced user reports regarding missing data in the Excel export tool.
    - Shipment status in exports consistently matches the 'itemsReadyLabel' displayed in the UI [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Bulk Fulfillment Planning**
    - **User Intent:** A logistics manager needs to identify all "Complete" orders from a batch of 50 to prepare for immediate shipping.
    - **Desired Experience:** The manager selects the orders in the dashboard and clicks export. The resulting spreadsheet includes a 'Status' column that clearly marks orders as 'Complete' or 'Partial', allowing them to filter the list in seconds rather than checking each row in the web interface [cite:source3, source4].

- **Scenario: Identifying Shipment Blockers**
    - **User Intent:** An admin user wants to see which orders are stalled due to missing items.
    - **Desired Experience:** Upon exporting the shipment list, the user can see the 'Partial' status for specific orders, prompting them to investigate those specific shipment summaries in the dashboard for detail on 'readyCount' vs 'totalCount' [cite:source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The Excel export tool must include a new column labeled 'Status' adjacent to the 'Order Number' column [cite:source2].
- **Requirement 2:** The 'Status' column must reflect the calculated readiness state (e.g., Complete, Partial) for each shipment [cite:source3].
- **Requirement 3:** The status data in the export must be derived from the same logic used to generate the dashboard's shipment summary labels [cite:source3].
- **Requirement 4:** The export functionality must maintain its existing performance profile for small-to-medium batches of orders.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Local Scope:** To maintain the 'Quick Fix' nature, logic changes are restricted to the dashboard export flow and should not involve global refactoring of export utilities [cite:source4].
- **Data Granularity:** This patch is limited to the 'Status' label; detailed item counts (e.g., '3 of 5 items ready') are out of scope for this version [cite:source4].
- **UI Consistency:** The terminology used in the Excel file must exactly match the terminology used in the dashboard UI to avoid user confusion [cite:source3].
- **No Schema Changes:** The fix should use existing calculated data and must not require changes to the underlying database schema.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The generated .xlsx file contains two distinct headers: "Order Number" and "Status".
- [ ] The "Status" column accurately populates with labels such as "Complete" or "Partial" for every row in the export [cite:source3].
- [ ] Exporting a batch of 100 shipments takes no more than 2 seconds longer than the current implementation.
- [ ] The export logic successfully handles orders with no items or null statuses without crashing the dashboard page.
- [ ] The 'Status' label in the Excel file is human-readable and matches the localized string shown in the UI summary [cite:source3].

# Scalable Actions Menu & Enhanced UX for Order Management

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The order detail page lacks essential management controls, forcing administrators to navigate back to the main dashboard to perform actions like order cancellation [cite:source8]. Furthermore, existing actions rely on unstyled browser prompts which degrade the professional user experience [cite:source2].
- **Business Goal:** Streamline order management workflows by providing a centralized, extensible UI for administrative actions directly within the order detail view.
- **Hypothesis:** Implementing a unified "Actions" menu will reduce navigation clicks by 40% for order-level updates and provide a scalable foundation for future features without cluttering the interface.
- **Success Metrics:**
    - 100% of order-level actions (Cancel, Confirm, etc.) are accessible via the new menu.
    - Zero reliance on `window.prompt` for cancellation reason inputs [cite:source2].
    - Parity of administrative controls between the main dashboard and the detail page [cite:source3, source8].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Administrative Order Cancellation**
    - **User Intent:** An Admin needs to cancel an order after reviewing its specific manufacturing items on the detail page.
    - **Desired Experience:** While viewing the order details, the Admin opens a clearly labeled "Actions" menu [cite:source1]. They select "Cancel Order," which triggers a clean, branded modal asking for a cancellation reason. After submitting, they see the UI update instantly to a "Cancelled" state with appropriate visual indicators [cite:source5, source7] without ever leaving the page.

- **Scenario: Feature Extensibility**
    - **User Intent:** A Product Manager wants to add a new "Re-prioritize Order" action to the system.
    - **Desired Experience:** Because the system uses a scalable menu and shared logic [cite:source4], the new action can be added to the dropdown menu without requiring a redesign of the page header or action row, maintaining UI consistency across both the dashboard and detail views.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must provide a unified "Actions" dropdown menu located prominently in the order detail header or action row [cite:source1].
- **Requirement 2:** Users must be presented with a custom-themed modal dialog for cancellation reasons, replacing the native browser prompt [cite:source2].
- **Requirement 3:** The cancellation workflow must allow for an optional or mandatory text reason that is persisted to the system record [cite:source6].
- **Requirement 4:** Order status updates must reflect optimistically in the UI to provide immediate feedback while the background operation completes [cite:source5].
- **Requirement 5:** Access to the Actions menu must be restricted based on user roles, matching existing permission logic for Admins and Managers [cite:source3].
- **Requirement 6:** Status visualizations in the detail page must utilize the established system-wide styling for consistency [cite:source7].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Consistency:** The shared logic used for the detail page must be compatible with the dashboard's existing action handlers to prevent divergent behaviors [cite:source4].
- **State Management:** Cancellation must trigger the full cascade of state changes, including clearing worker assignments and updating item-level workflow statuses [cite:source6].
- **UI Layout:** The menu must gracefully handle future growth (up to 5-7 actions) without obstructing manufacturing item details or status pills [cite:source1].
- **Rollback:** In the event of a network failure during action submission, the UI must gracefully roll back the optimistic update and notify the user.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The "Actions" menu is visible on the order detail page for authorized users [cite:source3, source8].
- [ ] Selecting "Cancel Order" opens a custom modal, not a browser prompt [cite:source2].
- [ ] Successful cancellation updates the order status pill to "Cancelled" using the correct CSS class [cite:source7].
- [ ] The cancellation reason is correctly saved and visible in the order record [cite:source6].
- [ ] The UI remains responsive and provides immediate feedback through optimistic updates [cite:source5].
- [ ] The dropdown menu supports at least one additional action (e.g., 'Confirm') to demonstrate scalability.

# Reliable Shared Action Logic for Order Cancellation

## 1. Context & Objectives

- **Problem Statement:** Admin and Managers currently face a disjointed workflow where they must leave the Order Detail page and return to the main dashboard to cancel an order [cite:source10]. This is due to the lack of cancellation UI and the fact that action logic is duplicated or trapped within specific page components [cite:source1, source7].
- **Business Goal:** Standardize order management operations across the platform to improve administrative efficiency and reduce code maintenance overhead.
- **Hypothesis:** By refactoring order actions into a shared logic layer, we can safely expose the cancellation feature on the detail page while ensuring behavior, validation, and state updates remain perfectly synchronized with the dashboard [cite:source8, source11].
- **Success Metrics:**
    - Zero discrepancy in cancellation behavior between the Dashboard and Detail views.
    - 100% of order-level actions on the Detail page powered by the shared logic hook.
    - Successful deployment of the 'Cancel' button in the Detail page action row [cite:source5].

---

## 2. User Scenarios

- **Scenario: Review and Revoke**
    - **User Intent:** An administrator reviewing a specific order's manufacturing progress decides the order must be halted immediately.
    - **Desired Experience:** Without navigating away from the order's manufacturing data, the user clicks a "Cancel" button located in the primary action row [cite:source5]. They provide a reason via a standard prompt [cite:source2], and the UI immediately reflects the "Cancelled" status [cite:source4, source9].
- **Scenario: Handling Sync Failures**
    - **User Intent:** An admin attempts to cancel an order during a period of poor connectivity.
    - **Desired Experience:** The system optimistically shows the order as cancelled [cite:source4]. When the background request fails, the shared logic automatically rolls the status back to its previous state and notifies the user, ensuring the detail page doesn't show stale or incorrect data [cite:source4].

---

## 3. Functional Requirements

- **Requirement 1:** The Order Detail page must include a "Cancel Order" button within the existing action row [cite:source5].
- **Requirement 2:** All order status transitions (specifically cancellation) must be handled by a centralized logic hook to prevent duplication [cite:source7, source8].
- **Requirement 3:** The cancellation process must capture a user-provided reason before executing the update [cite:source2].
- **Requirement 4:** Upon cancellation, the system must transition the order status and all associated manufacturing items to 'cancelled' [cite:source3, source6].
- **Requirement 5:** Worker assignments associated with the order's items must be cleared automatically upon successful cancellation [cite:source3].
- **Requirement 6:** The interface must use optimistic updates to provide immediate visual feedback to the user [cite:source4].

---

## 4. Constraints & Guardrails

- **UX Consistency:** The cancellation flow must utilize the existing `window.prompt` pattern for reason entry to maintain consistency with the dashboard and keep implementation scope contained [cite:source2].
- **Security:** The cancellation action must only be visible and executable by users with Admin or Manager roles [cite:source1].
- **Visual Standards:** Status changes must be visualized using the existing `status-pill` CSS architecture [cite:source9].
- **API Integration:** Must use the existing `PATCH /api/orders/${orderId}` endpoint with the standard action payload [cite:source2].

---

## 5. Acceptance Criteria

- [ ] A "Cancel Order" button is visible in the action row of the Order Detail page for authorized users.
- [ ] Clicking the button triggers a prompt asking for a cancellation reason.
- [ ] Submitting a reason triggers an optimistic update where the order status pill changes to "Cancelled" immediately.
- [ ] The shared logic successfully hits the API with the correct `cancelReason` and `action: 'cancel'` payload.
- [ ] If the API call fails, the UI status pill reverts to the previous status without requiring a page refresh.
- [ ] Order items are verified as 'cancelled' in the database and manufacturing worker assignments are cleared after the action is performed.
- [ ] The logic refactor is verified to be shared between the Dashboard side-panel and the Detail page.

# Quick Action Row Integration

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admins currently cannot cancel an order while viewing its details, forcing them to return to the main dashboard or use a side panel, which disrupts the management workflow.
- **Business Goal:** Increase operational efficiency for order managers by centralizing all critical order lifecycle actions on the detail page.
- **Hypothesis:** Adding a direct cancellation action to the detail page will reduce the average time spent on order lifecycle management and decrease navigation friction.
- **Success Metrics:**
    - 100% of order-level actions available on the dashboard are also available on the detail page.
    - Positive feedback from operations staff regarding reduced navigation steps.
    - Successful processing of cancellation reasons through the existing API schema.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Direct Order Management**
    - **User Intent:** An Admin is reviewing an order's item list and manufacturing status and decides the order must be cancelled due to a stock issue.
    - **Desired Experience:** Without leaving the page, the user clicks a button in the order header, provides a reason, and sees the page status immediately update to 'Cancelled' [cite:source1, source5].
- **Scenario: Permission-Based Access**
    - **User Intent:** A standard view-only user or worker accesses the order detail page.
    - **Desired Experience:** The 'Cancel Order' action is not visible to them, preventing unauthorized state changes [cite:source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must display a 'Cancel Order' button within the primary action row of the order summary section [cite:source1].
- **Requirement 2:** The cancellation button must trigger a prompt requesting a 'Cancellation Reason' from the user [cite:source2].
- **Requirement 3:** The system must validate that a reason is provided before proceeding with the cancellation request [cite:source2].
- **Requirement 4:** Upon confirmation, the system must trigger a status update to the server including the order ID and the provided reason [cite:source2].
- **Requirement 5:** The interface must use optimistic UI updates to show the 'Cancelled' status pill immediately while the server processes the request [cite:source3, source6].
- **Requirement 6:** If the server update fails, the interface must revert to the previous status and inform the user [cite:source3].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Visual Consistency:** The button must use the existing 'danger' styling (e.g., red color/borders) to match the dashboard's cancellation UI [cite:source4].
- **Logic Duplication:** To maintain a Small (S) delivery size, this solution will replicate existing inline logic rather than requiring a full architectural refactor of shared components.
- **Interaction Pattern:** The solution will use the native browser prompt for input to ensure consistency with current admin dashboard patterns [cite:source2].
- **Role Restriction:** The action must only be visible/executable by users with Admin or Manager level permissions [cite:source4].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The 'Cancel Order' button is visible in the order summary panel on the detail page [cite:source1].
- [ ] Clicking the button opens a prompt asking for a cancellation reason [cite:source2].
- [ ] Submitting a reason correctly triggers a 'cancelled' status transition on the server [cite:source2, source5].
- [ ] The order status pill on the page updates to 'Cancelled' using the standard system styling [cite:source5, source6].
- [ ] All worker assignments associated with the order are cleared upon successful cancellation.
- [ ] The action is hidden or disabled for non-admin users [cite:source4].

# Enterprise Audit & Config Framework

## 1. Context & Objectives

- **Problem Statement:** Operational data and wage attributions are frequently lost or made inaccessible due to automatic ID nullification [cite:source1], restrictive 48-hour pruning routines [cite:source3], and conflicting timezone logic between global servers and local factories [cite:source2].
- **Business Goal:** Provide an enterprise-grade auditing and configuration layer that ensures data integrity and financial transparency for high-volume manufacturing environments.
- **Hypothesis:** By decoupling worker attribution from active item state and allowing regional timezone customization, we will eliminate the "vanishing data" problem and reduce administrative overhead by 30%.
- **Success Metrics:**
    - Zero data loss incidents reported due to worker ID nullification [cite:source1][cite:source4].
    - 100% of pruned historical records are searchable and viewable via the Archive UI [cite:source3].
    - Dashboard reporting windows perfectly align with local factory shifts across different geographic regions [cite:source2].

---

## 2. User Scenarios

- **Scenario: Reconciling Weekly Wages**
    - **User Intent:** A factory manager needs to verify work completed five days ago to process weekly payouts.
    - **Desired Experience:** The manager opens the Archive Management UI, selects the date range from last week, and immediately sees all completed items and the workers who performed them, even though those items were pruned from the active dashboard days ago [cite:source3][cite:source5].

- **Scenario: Night Shift Reporting**
    - **User Intent:** A supervisor in IST (India Standard Time) needs to see "Today's" production totals at 2:00 AM local time.
    - **Desired Experience:** Instead of seeing an empty dashboard due to a UTC midnight reset [cite:source2], the supervisor sees accurate, continuous data for their local shift because they have configured their reporting timezone to IST in the regional settings.

- **Scenario: Auditing Disputed Records**
    - **User Intent:** An administrator needs to investigate why a specific order is missing worker attribution.
    - **Desired Experience:** The administrator accesses the Activity Ledger and sees a permanent audit trail of every stage transition, including the worker ID, even if the item has since moved to a 'terminal' stage that would normally nullify the worker link [cite:source1][cite:source4].

---

## 3. Functional Requirements

- **Requirement 1:** The system must maintain a permanent Activity Ledger for all item stage transitions that persists worker IDs regardless of the item's current status [cite:source1][cite:source4].
- **Requirement 2:** Users must be able to configure a "Reporting Timezone" at the organizational or regional level to control when daily dashboard filters reset [cite:source2].
- **Requirement 3:** A dedicated Archive Management UI must be provided to search, filter, and view data that has been moved out of the active operational state [cite:source3][cite:source5].
- **Requirement 4:** The persistence layer must be updated to ensure relational links between workers and items are not severed during routine data pruning or synchronization [cite:source4].
- **Requirement 5:** Historical wage reports must be exportable directly from the Archive UI for financial reconciliation.

---

## 4. Constraints & Guardrails

- **Performance:** Archive UI searches must be paginated and isolated from the active operational database to ensure no performance degradation for real-time factory floor apps.
- **Data Privacy:** Access to the Archive Management UI and Activity Ledger must be restricted to users with 'Manager' or 'Admin' roles.
- **Immutability:** Once an entry is written to the Activity Ledger, it must be immutable to prevent retroactive tampering with wage data.
- **Scope:** This framework replaces the existing 48-hour pruning logic [cite:source3] with a structured archival process, but does not eliminate the need for periodic data cleanup to manage storage costs.

---

## 5. Acceptance Criteria

- [ ] The Activity Ledger accurately captures worker IDs for 100% of completed tasks, confirmed via test transactions [cite:source1].
- [ ] Dashboards updated at 12:00 AM in the configured regional timezone rather than 5:30 AM IST/00:00 UTC default [cite:source2].
- [ ] Orders older than 48 hours that meet the 'shipped' or 'cancelled' criteria are successfully retrieved and displayed in the Archive UI [cite:source5].
- [ ] Relational links between workers and items remain intact in the database even after the item is moved to an archive status [cite:source4].
- [ ] The system supports at least three different regional timezone configurations simultaneously without cross-region data leakage.

# Resilient Activity Ledger

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Wage data for factory workers frequently disappears or resets incorrectly because worker identity is deleted when tasks finish [cite:source1], and timezone mismatches between backend and mobile apps cause data to fall into the wrong daily buckets [cite:source2].
- **Business Goal:** Ensure accurate, permanent wage attribution for all completed work to maintain worker trust and operational transparency.
- **Hypothesis:** By creating an immutable ledger that records work events independently of order status, we can prevent data loss during state changes [cite:source1] and archival routines [cite:source3].
- **Success Metrics:**
    - Zero reports of "missing" wages for tasks completed within the last 30 days.
    - 100% consistency between 'Yesterday' and 'Today' buckets across mobile and web interfaces.
    - Elimination of the 5:30 AM IST "data reset" phenomenon [cite:source2].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: End-of-Shift Wage Verification**
    - **User Intent:** A factory worker wants to verify their total earnings for the current day before leaving the factory at 7:00 PM IST.
    - **Desired Experience:** The system correctly attributes every task they completed, even if the order was marked as "Shipped" and synchronized immediately. The totals match exactly what they tracked manually, with no records lost to ID nullification [cite:source1].
- **Scenario: Morning Performance Review**
    - **User Intent:** A manager reviews the previous day's output at 8:00 AM IST to finalize daily payroll.
    - **Desired Experience:** Because the system now recognizes IST as the standard reporting day, the "Yesterday" view shows all work from the previous full factory shift, rather than resetting at UTC midnight (5:30 AM IST) [cite:source2].
- **Scenario: Reconciling Older Records**
    - **User Intent:** A worker queries a payment discrepancy from three days ago.
    - **Desired Experience:** Even though the orders have been pruned from the active dashboard to save system memory [cite:source3, source4], the system fetches the specific activity from the ledger, allowing the manager to see exactly who did the work and when.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must record an immutable entry for every work assignment and completion event that remains intact even if the primary item record is updated or deleted [cite:source1].
- **Requirement 2:** All date-based filtering and daily rollups must be calculated using Indian Standard Time (IST) to match physical factory operating hours [cite:source2].
- **Requirement 3:** Worker-to-item associations must be preserved permanently in the ledger, specifically bypassing the logic that currently nullifies IDs upon stage completion [cite:source1].
- **Requirement 4:** The reporting interface must support on-demand fetching of ledger records older than 48 hours, bridging the gap created by automatic pruning [cite:source3].
- **Requirement 5:** The system must reconcile mobile synchronization events against the ledger to prevent duplicate or missing entries during offline-to-online transitions.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Volume:** The activity ledger should store only essential attribution data (Worker ID, Task, Timestamp, Status) to prevent excessive growth compared to the full order state.
- **Consistency:** Ledger entries must be generated at the moment of state transition to ensure the "truth" is captured before any potential data pruning occurs [cite:source3].
- **Reporting Only:** The ledger is a read-only historical record; it should not be used for real-time order routing or inventory management logic.
- **Privacy:** Wage and activity data must only be visible to the specific worker and authorized administrative staff.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Completed items retain their worker attribution in the database even after moving to "Shipped" or "Cancelled" status [cite:source1, source4].
- [ ] Daily totals do not change or reset when the clock strikes 12:00 AM UTC (5:30 AM IST) [cite:source2].
- [ ] Managers can generate a report for a specific worker covering a 7-day period, including items that have been archived [cite:source3].
- [ ] The mobile app and web dashboard display identical values for "Items Completed Today" regardless of the user's browser timezone.
- [ ] The system handles high-frequency updates (multiple workers finishing tasks simultaneously) without dropping ledger entries.

# Operational Reality Alignment

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Factory workers and managers currently experience data loss where completed work 'disappears' or worker attribution is wiped due to conflicting timezone logic (UTC vs IST) and aggressive data pruning routines [cite:source1][cite:source2].
- **Business Goal:** Ensure 100% accuracy and visibility of wage-related data for the current work week to maintain worker trust and streamline payroll verification.
- **Hypothesis:** By standardizing the system on Indian Standard Time (IST) and extending the data retention window, we will eliminate the '5:30 AM reset' confusion and the loss of historical records during the weekly payroll cycle.
- **Success Metrics:**
    - 0% rate of 'assignedWorkerId' being nullified for completed items in the active window.
    - Dashboard 'Yesterday' filters consistently show 24 hours of IST data without a 5.5-hour offset error.
    - Workers can view their own production history for at least 7 rolling days.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The Morning Shift Review**
    - **User Intent:** A production manager arrives at 7:00 AM IST and wants to review the total output from 'Yesterday'.
    - **Desired Experience:** The manager selects the 'Yesterday' filter and sees all items completed until midnight IST. Unlike the previous system, the data does not 'reset' or shift at 5:30 AM IST (UTC midnight), ensuring the morning report matches the actual previous day's production [cite:source2].

- **Scenario: Weekly Wage Verification**
    - **User Intent:** A worker wants to verify the items they finished 4 days ago to ensure their weekly payout is correct.
    - **Desired Experience:** The worker opens their history on the mobile app. Even though the items are in a terminal 'shipped' state, they are still visible because the system now retains active records for 7 days rather than deleting them after 48 hours [cite:source3][cite:source4].

- **Scenario: Post-Completion Attribution**
    - **User Intent:** A manager needs to check who performed the 'Finishing' stage on an order that was shipped three days ago.
    - **Desired Experience:** When viewing the order details, the worker's name is still clearly associated with the completed stage. The system has stopped the practice of wiping the worker ID once the item leaves the active assembly stages [cite:source1][cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must preserve the association between a worker and an item indefinitely, or at least until the record is fully archived, regardless of whether the stage is active or complete [cite:source1].
- **Requirement 2:** All date-based filtering logic (e.g., 'Today', 'Yesterday') must be calculated using the GMT+5:30 (IST) offset to align with factory floor operations [cite:source2].
- **Requirement 3:** The active data window (the duration before records are moved to long-term storage/archives) must be increased from 48 hours to 168 hours (7 days) [cite:source3][cite:source4].
- **Requirement 4:** Terminal statuses (e.g., 'Shipped', 'Cancelled') must remain visible in the standard dashboard views for the duration of the 7-day active window.

---

## 4. Constraints & Guardrails
- **No New Infrastructure:** This solution must be achieved by modifying existing logic and constants; the introduction of new database tables or ledger systems is excluded (see sibling option 'Resilient Activity Ledger').
- **Fixed Timezone:** The system will be hardcoded to IST for all users; per-user or per-region timezone configuration is out of scope [cite:source2].
- **Storage Impact:** Extending the pruning window from 2 to 7 days will increase the memory/state footprint; the system must remain performant with ~3.5x more active records.
- **Retroactive Correction:** This update will not recover data where 'assignedWorkerId' has already been nullified in the database [cite:source5].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Completed order items in the database retain their `workerId` and do not show as `undefined` or `null` [cite:source1].
- [ ] The dashboard 'Yesterday' filter correctly captures work done between 00:00:00 and 23:59:59 IST [cite:source2].
- [ ] Orders marked as 'Shipped' on a Monday remain visible in the standard active dashboard until the following Monday [cite:source4].
- [ ] Mobile app syncs do not overwrite backend worker assignments with null values during state reconciliation [cite:source1].
- [ ] The '5:30 AM reset' behavior where 'Today's' data becomes 'Yesterday's' data mid-morning is eliminated [cite:source2].

# Server-Side Batch Payroll Reporting

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admins currently lack a way to export granular wage data for payroll, forcing them to manually transcribe data or take screenshots from individual worker profiles [cite:source6]. Existing exports are limited to productivity trends and lack the itemized financial details required for offline accounting [cite:source3].
- **Business Goal:** Automate the payroll data collection process to reduce administrative overhead and ensure 100% accuracy in worker payouts.
- **Hypothesis:** Implementing a server-side batch reporting service will allow admins to process payroll for the entire workforce in a single action, scaling beyond the current browser-side memory limitations [cite:source1].
- **Success Metrics:**
    - Reduction in time spent on weekly payroll processing from hours to minutes.
    - 100% parity between exported totals and dynamic system calculations [cite:source4].
    - Zero browser crashes when exporting datasets exceeding 1,000 transaction rows.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: End-of-Month Batch Payroll**
    - **User Intent:** An administrator needs to calculate the total monthly earnings for all 50+ workers to initiate bank transfers.
    - **Desired Experience:** The admin navigates to a bulk dashboard, selects the previous month, and clicks "Export Team Payroll." The system processes the request on the server and provides a formatted Excel file containing a summary sheet for all workers and individual detailed sheets for each worker's task completions [cite:source4, source5].
- **Scenario: Historical Wage Audit**
    - **User Intent:** A manager needs to verify why a worker's pay was lower than expected for a specific week three months ago.
    - **Desired Experience:** The manager enters the specific worker's ID and the historical date range. The system reconstructs the earnings based on the specific rates active at that time and provides an itemized list of every completed task, including Order IDs and timestamps [cite:source6, source7].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must support server-side generation of `.xlsx` files to handle large volumes of data without impacting client-side performance [cite:source1].
- **Requirement 2:** Users must be able to filter exports by specific date ranges (start and end dates) and by worker teams (e.g., Tailors vs. Cutting).
- **Requirement 3:** Reports must include granular transaction data, mapping every task completion to its corresponding Order ID, task type, and applied rate [cite:source5, source6].
- **Requirement 4:** The export must calculate earnings dynamically based on the role-based rates stored in the system at the time of completion [cite:source4].
- **Requirement 5:** The output file must be "neatly" formatted with professional headers, data types (currency, dates), and summary totals for immediate use in accounting software [cite:source6].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Performance:** Report generation must not lock database tables or significantly degrade API response times for active production workers.
- **Scalability:** The solution must be capable of processing at least 12 months of historical data for a single worker without timing out.
- **Privacy:** Wage data exports must be restricted to users with 'Administrator' or 'Owner' permissions; standard managers should not have access to full payroll files.
- **Scope:** This feature provides the data for payroll; it does not include an interface for making actual payments or integrating with bank APIs.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Admin can trigger a batch export for a team of workers for a custom date range.
- [ ] The generated Excel file contains a summary tab with total earnings per worker.
- [ ] The Excel file contains itemized logs showing every order-item completion that contributed to the total [cite:source7].
- [ ] Calculations in the export match the "Source of Truth" dynamic joins used in the web dashboard [cite:source4, source6].
- [ ] Files are delivered via a downloadable link or direct stream once server processing is complete.
- [ ] The system correctly handles workers with multiple roles and differing wage rates [cite:source4].

# Neat Multi-Sheet Excel Report

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admins are currently forced to use screenshots or manual transcription from worker profile pages to process payroll because no structured export option exists [cite:source1]. Existing team-level reports lack the itemized detail required for individual worker compensation audits [cite:source3].
- **Business Goal:** Streamline administrative workflows by providing a "neat," formatted Excel export that serves as a definitive record for offline payroll processing.
- **Hypothesis:** By providing a multi-sheet Excel file that separates high-level earnings from granular task data, we will eliminate the need for manual data entry and reduce payroll-related support inquiries.
- **Success Metrics:**
    - 100% accuracy in wage calculations between the exported file and the system dashboard [cite:source5].
    - Adoption of the export tool by admins during the weekly payroll cycle.
    - Zero additional external library dependencies by leveraging existing tooling [cite:source2].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Payroll Reconciliation**
    - **User Intent:** An admin needs to pay a specific tailor for their weekly work.
    - **Desired Experience:** The admin navigates to the worker's profile and clicks a single "Export Report" button. They receive a professionally formatted Excel file. The first sheet shows them exactly how much to pay (Total Earnings), and the second sheet allows them to double-check specific high-value orders if there is a discrepancy [cite:source1][cite:source5].

- **Scenario: Worker Inquiry Resolution**
    - **User Intent:** A worker claims they were underpaid for a specific set of items completed yesterday.
    - **Desired Experience:** The admin opens the worker's profile, exports the report, and filters the "Details" sheet by date. They can clearly see every item the worker completed, the role rate applied (e.g., 180 for tailoring), and the final calculated wage for each item to explain the total to the worker [cite:source4][cite:source6].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must generate a formatted Excel file (.xlsx) directly from the worker profile page [cite:source1][cite:source2].
- **Requirement 2:** The export must contain a "Summary" sheet featuring aggregate metrics: Worker Name, Total Earnings for the period, Total Items Completed, and Active Assignments [cite:source5].
- **Requirement 3:** The export must contain a "Details" sheet with a line-item log: Item ID, Order ID, Completion Timestamp, Role/Task Type, and Calculated Wage [cite:source6].
- **Requirement 4:** Wages in the report must be calculated using the standardized system rates (e.g., 180 for Tailors and 140 for Cutting) to ensure consistency with backend logic [cite:source4].
- **Requirement 5:** The export should automatically include data from the last 30 days of activity by default [cite:source5].

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Library Usage:** The solution must use the existing `xlsx` library already present in the project environment; no alternative export libraries should be introduced [cite:source2].
- **Data Consistency:** The exported totals must match the dynamic totals displayed on the worker profile UI at the time of export [cite:source5].
- **Scope:** This feature is limited to individual worker profile exports; aggregate team-wide batch reporting is outside the scope of this specific requirement.
- **Performance:** File generation must occur in the browser without requiring a dedicated background job or long-running server process.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The export button is visible and functional on the Worker Profile page.
- [ ] The generated file is a valid .xlsx file with at least two named sheets ("Summary" and "Details") [cite:source1].
- [ ] The Summary sheet correctly calculates the sum of all earnings listed in the Details sheet.
- [ ] The Details sheet includes every item completed by the worker within the target date range [cite:source6].
- [ ] Role-based rates (180/140) are correctly applied to individual items based on the worker's assigned task type [cite:source4].
- [ ] The file name includes the worker's name and the current date for easy filing (e.g., `WorkerName_Payroll_2023-10-27.xlsx`).

# Quick Profile CSV Export

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admins currently lack a way to export individual worker earnings and task history from the profile page, forcing them to use screenshots or manual data entry for payroll [cite:source3].
- **Business Goal:** Streamline the administrative overhead of payroll processing by providing a portable data format for individual worker performance.
- **Hypothesis:** Adding a client-side CSV export button will reduce the time admins spend on weekly worker reconciliation by allowing them to import data directly into accounting software.
- **Success Metrics:**
    - 100% of workers with active completion history have an accessible export action.
    - Zero reported errors regarding data mismatch between the UI and the exported CSV.
    - Positive qualitative feedback from admins regarding the speed of payroll preparation.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Weekly Payroll Verification**
    - **User Intent:** An administrator needs to verify the weekly payout for a specific tailor against their physical ledger.
    - **Desired Experience:** The admin navigates to the worker's profile, sees the calculated weekly earnings, and clicks "Download CSV." They immediately receive a file containing the breakdown of completed items and daily earnings totals which they can cross-reference in Excel without re-typing figures [cite:source1].
- **Scenario: Worker Performance Review**
    - **User Intent:** A manager wants to share a list of recently completed tasks with a worker to discuss productivity rates.
    - **Desired Experience:** The manager exports the worker's history from the profile page. The resulting file provides a clear list of orders and completion dates, making it easy to discuss specific assignments in an offline meeting.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must provide a prominent "Download CSV" button on the individual worker profile view [cite:source4].
- **Requirement 2:** The export must include summary metrics currently visible on the page, including daily, weekly, and monthly earnings [cite:source1].
- **Requirement 3:** The export must include a granular list of completed items, featuring the order reference, stage completed, and completion date [cite:source1].
- **Requirement 4:** Data generation must occur immediately upon clicking without requiring a page reload or backend request [cite:source2].
- **Requirement 5:** The CSV file naming convention should include the worker's name and the current date for easy filing (e.g., `WorkerName_Earnings_2023-10-27.csv`).

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Scope Limitation:** This feature is restricted to the data currently loaded in the worker profile view; it does not support custom historical date ranges (reserved for more complex reporting tiers).
- **Format Restriction:** The export will be provided in simple CSV format only; multi-sheet Excel formatting or advanced styling is out of scope for this lightweight solution.
- **Data Privacy:** Exports must only contain performance and wage data; sensitive worker PII (Personal Identifiable Information) such as home addresses or banking details must not be included.
- **UX Consistency:** The export action must follow the existing pattern used for team-level productivity exports to ensure user familiarity [cite:source4].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The "Download CSV" button is clearly visible on the worker profile page.
- [ ] The exported file opens correctly in common spreadsheet software (Excel, Google Sheets, Numbers).
- [ ] The CSV includes a header row accurately labeling all columns (e.g., Date, Order ID, Stage, Rate, Earnings).
- [ ] Total earnings figures in the CSV match the totals displayed in the UI for the same period [cite:source1].
- [ ] Clicking the button does not cause any flickering or layout shifts in the profile view.

# Real-time Wage Ledger

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current wage dashboard suffers from linear performance degradation because it calculates earnings by scanning all historical order data in-memory every time a user views their profile [cite:source1]. As order volume grows, this O(N) scanning approach creates unacceptable lag [cite:source2].
- **Business Goal:** Eliminate dashboard latency and reduce server-side compute costs by moving wage aggregation from the application layer to a persistent database ledger.
- **Hypothesis:** By pre-calculating earnings at the moment work is recorded, we can transform expensive aggregation tasks into simple O(1) database lookups, ensuring the dashboard remains responsive regardless of historical data size.
- **Success Metrics:**
    - Dashboard load times for worker profiles consistently under 200ms.
    - Zero "All Time" filter timeouts or browser hangs for long-tenured workers.
    - 100% data parity between the pre-calculated ledger and the raw order timeline.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-time Earnings Verification**
    - **User Intent:** A tailor wants to verify they were credited correctly for finishing a garment immediately after submitting the work.
    - **Desired Experience:** Upon marking a stage as "Completed," the worker navigates to their dashboard and sees their "Today's Earnings" updated instantly. There is no loading spinner or delay while the system recalculates their entire history; the new total is reflected immediately because the ledger updated in the background [cite:source2].
- **Scenario: Multi-Year Performance Review**
    - **User Intent:** An admin needs to view a worker's total lifetime earnings for a performance review.
    - **Desired Experience:** The admin selects the "All" time range. Despite the worker having thousands of historical entries, the data appears instantly. The system fetches the pre-calculated sum from the ledger rather than unnesting and scanning years of JSONB timelines [cite:source1, source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must maintain a persistent ledger table that stores aggregated earnings by worker ID and date.
- **Requirement 2:** Earnings must be incrementally updated the moment an item's status changes to 'completed' [cite:source2].
- **Requirement 3:** The ledger must automatically apply the correct piece-rate by looking up the composite role and product type association [cite:source3].
- **Requirement 4:** The system must support a "Reconciliation" mode where the ledger can be rebuilt from raw order data if rates are retroactively changed [cite:source4].
- **Requirement 5:** Dashboard queries must fetch data exclusively from the ledger for time-series displays, avoiding the order-item tables entirely during standard viewing.

---

## 4. Constraints & Guardrails
- **Data Integrity:** Ledger updates must be atomic; an earnings update must either succeed or fail entirely alongside the order status change.
- **Temporal Bounds:** While the ledger allows for fast O(1) lookups, the default UI view should still respect a rolling window (e.g., 2 months) to limit the payload size transferred to the client.
- **Storage Overhead:** The solution adds a new database table; however, the storage cost of a summary table is significantly lower than the compute cost of repetitive full-table scans [cite:source5].
- **Backward Compatibility:** Historical data existing before the ledger's creation must be migrated (backfilled) to ensure "All Time" totals are accurate.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard loads in under 200ms for a test worker account with 20,000+ historical order items.
- [ ] Completing a stage in the mobile app triggers an immediate increment in the ledger summary.
- [ ] The ledger correctly calculates earnings for complex items using the composite role-product rate engine [cite:source3].
- [ ] Admins can run a reconciliation script that validates ledger totals against raw JSONB timelines and identifies any discrepancies [cite:source5].
- [ ] The frontend "All" filter no longer causes a linear increase in network payload size or processing time.

# SQL Aggregation Engine

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The wages dashboard calculates earnings by scanning all historical records in memory, leading to linear performance degradation (O(N)) and browser lag as order volume grows [cite:source1][cite:source4].
- **Business Goal:** Maintain a high-performance administrative experience by decoupling dashboard speed from the total size of the historical database.
- **Hypothesis:** Moving wage computation to the database layer and enforcing a default time window will ensure dashboard load times remain constant, even for workers with years of history [cite:source2][cite:source3].
- **Success Metrics:**
    - Dashboard load times for worker profiles remain under 2 seconds regardless of total historical volume.
    - Significant reduction in browser memory overhead and CPU usage during wage review.
    - Zero reports of "browser unresponsive" errors when opening worker wage summaries.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Routine Performance Review**
    - **User Intent:** A manager needs to check a worker's earnings for the current month.
    - **Desired Experience:** Upon opening the profile, the dashboard displays current earnings immediately. The system defaults to a 2-month rolling window, so the manager doesn't wait for years of irrelevant data to load [cite:source3]. The calculations are done instantly by the server, providing a fluid experience.
- **Scenario: Historical Audit**
    - **User Intent:** An auditor needs to verify earnings for a specific quarter from the previous year.
    - **Desired Experience:** The auditor selects a specific date range. Instead of downloading every order from that period to calculate a total, the system sends a request to the database, which returns only the aggregated sum [cite:source2]. This prevents the UI from freezing or crashing during large-scale lookups [cite:source1].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must default all wage views and dashboard summaries to a 2-month rolling window unless a custom range is explicitly selected [cite:source3].
- **Requirement 2:** Total earnings must be calculated on the server using database-level aggregation rather than iterating through records in the application [cite:source2][cite:source4].
- **Requirement 3:** The aggregation logic must correctly map worker roles (e.g., 'tailor') to their corresponding work categories (e.g., 'stitching') to apply the correct piece rates [cite:source5].
- **Requirement 4:** The engine must support the application of both global rates and custom rates defined for specific item categories [cite:source5].
- **Requirement 5:** Date-based filtering must be applied before any aggregation occurs to minimize the computational surface area.

---

## 4. Constraints & Guardrails
- **Calculation Accuracy:** The new database-level calculation must produce results identical to the current legacy in-memory calculation [cite:source4].
- **Rate Logic Persistence:** Complex mappings for composite keys (role + product type) must be maintained [cite:source5].
- **No Pre-calculation:** This solution focuses on on-demand calculation (PostgreSQL RPC); it does not include maintaining a persistent ledger or summary table (which is reserved for higher-tier options).
- **Interface Stability:** Changes to the backend aggregation should not require a redesign of the frontend dashboard UI components.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard defaults to a "Last 60 Days" view upon initial load [cite:source3].
- [ ] Navigating to a worker profile with over 10,000 historical order entries does not cause the browser to hang [cite:source1].
- [ ] Wage totals calculated via the new SQL engine match legacy manual calculations for a sample of 50 varied worker profiles [cite:source4].
- [ ] The system correctly applies custom piece rates when they exist, falling back to global rates otherwise [cite:source5].
- [ ] Selecting "Custom Range" triggers a server-side aggregation for that specific window rather than a full history fetch.

# Optimized Client-Side Wage Fetching

## 1. Context & Objectives

- **Problem Statement:** The wages dashboard and worker profiles experience significant lag because the system performs an in-memory scan of the entire historical order dataset to calculate earnings [cite:source2, source3]. As order volume grows, this O(N) processing causes linear performance degradation [cite:source3].
- **Business Goal:** Restore dashboard responsiveness and ensure worker earning profiles load quickly regardless of the business's age or total historical order volume.
- **Hypothesis:** By enforcing a 2-month default rolling window and filtering data at the database query level, we can reduce the input size (N) for calculations by over 80% for most users, leading to near-instantaneous load times [cite:source1].
- **Success Metrics:**
    - Dashboard load time reduced to under 2 seconds for average worker profiles.
    - 90% of user sessions utilize the default 2-month window without needing manual expansion.
    - Elimination of browser "Page Unresponsive" errors during wage calculations.

---

## 2. User Scenarios

- **Scenario: Daily Earnings Review**
    - **User Intent:** A manager wants to check the earnings of their tailors for the current pay period.
    - **Desired Experience:** Upon opening the dashboard, the data loads immediately because the system only fetches and processes orders from the last 60 days by default [cite:source1]. The manager sees current productivity without waiting for years of historical data to be parsed [cite:source3].

- **Scenario: Historical Audit**
    - **User Intent:** A manager needs to verify earnings for a worker from six months ago for a specific query.
    - **Desired Experience:** The manager notices the default view is for the last 2 months. They use a date-range selector to expand the window to the specific historical month. While this specific request takes slightly longer than the default view, it remains faster than the previous global scan because it is still bounded to a specific month rather than "All Time."

---

## 3. Functional Requirements

- **Requirement 1:** The system must default all wage and worker profile views to a rolling 2-month window (60 days) [cite:source1].
- **Requirement 2:** The backend data retrieval must be updated to accept and respect date-range parameters, returning only the orders completed within that window [cite:source1].
- **Requirement 3:** The wage calculation logic must remain identical to the existing piece-rate engine but operate only on the reduced data subset provided by the backend [cite:source2].
- **Requirement 4:** The user interface must include a visible date-range preset (e.g., "Last 60 Days") to inform the user of the current temporal filter [cite:source1].
- **Requirement 5:** Users must be able to override the default window to select specific historical start and end dates.

---

## 4. Constraints & Guardrails

- **Compute Location:** Wage calculations must remain in the application layer for this version to minimize architectural complexity; performance gains will be achieved through data volume reduction (N reduction) rather than algorithmic changes [cite:source1].
- **Persistence:** No new database tables or pre-calculated ledgers are to be created for this option; all calculations remain on-demand.
- **UI Consistency:** The date-range selector must be consistent across the main wages dashboard and individual worker profiles.
- **Data Integrity:** The temporal filter must be applied to the "completion date" of items to ensure earned wages are not accidentally excluded from the active window [cite:source2].

---

## 5. Acceptance Criteria

- [ ] The default state of the wages page loads exactly 60 days of data on initial navigation [cite:source1].
- [ ] The network payload size for the wages dashboard is significantly smaller than the "All Time" historical fetch [cite:source3].
- [ ] Changing the date range in the UI triggers a new backend request with the updated filters.
- [ ] Calculation accuracy is verified to match the previous system's totals when the same date ranges are compared.
- [ ] The "All" filter is removed or discouraged via a warning if the user attempts to fetch more than 12 months of data at once.

# Comprehensive Backend & Architecture Overhaul

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users experience significant delays and visual disruption when navigating between dashboard views and order details, caused by inefficient database queries, unoptimized navigation patterns, and a fragmented caching strategy [cite:source1, source5].
- **Business Goal:** Improve operational efficiency for admin staff by creating a seamless, high-performance interface that reduces wait times and minimizes cognitive load during task switching.
- **Hypothesis:** By refactoring the data access layer to be surgical rather than monolithic and implementing a shared layout architecture, we will eliminate UI flickering and provide near-instantaneous page transitions.
- **Success Metrics:**
    - 0% occurrences of sidebar/header remounting during internal dashboard navigation.
    - Average time-to-interact for order detail pages reduced by >40%.
    - 100% of dashboard pages utilize the unified caching infrastructure.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Rapid Order Triage**
    - **User Intent:** An administrator needs to review five recent orders in quick succession to verify shipping details.
    - **Desired Experience:** The user clicks an order, views the details instantly thanks to pre-optimized fetching, and hits the 'Back' button to return to the dashboard without the list or sidebar reloading [cite:source4, source5]. The transition is fluid, with no full-page loading spinners.
- **Scenario: Cross-Sectional Worker Analysis**
    - **User Intent:** A manager is reviewing wages and needs to jump between worker profiles and the main dashboard frequently.
    - **Desired Experience:** Navigation between these distinct views preserves the application context (the sidebar remains fixed). Data for each profile loads in the background while the UI remains interactive, utilizing previously cached worker data to prevent blank screens [cite:source6, source7].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must utilize a shared layout architecture for all dashboard-related views to ensure consistent UI components (like navigation bars) do not re-render during page transitions [cite:source5].
- **Requirement 2:** Data fetching logic must be restricted to requested fields only, specifically excluding large metadata or 'raw' payloads unless explicitly required by the current view [cite:source2].
- **Requirement 3:** Internal backend processes must execute independent data requests (e.g., order details vs. timeline events) in parallel rather than sequentially [cite:source1, source3].
- **Requirement 4:** Implement a standardized 'stale-while-revalidate' caching mechanism that is shared across all admin modules to ensure consistent data freshness and loading behavior [cite:source7].
- **Requirement 5:** Navigation components must prioritize standard browser history patterns to enable instant 'back/forward' movement without triggering fresh network requests [cite:source4].
- **Requirement 6:** The interface must suppress global loading shells if valid cached data is available, only showing non-disruptive progress indicators for background updates [cite:source6].

---

## 4. Constraints & Guardrails
- **Data Consistency:** Caching must include a robust invalidation strategy to ensure users never view critically outdated order statuses.
- **Deep Linking:** Architectural changes must not break the ability for users to share or bookmark direct links to specific orders or worker profiles.
- **Fallthrough Logic:** In cases where local data is missing, the system must handle external provider timeouts gracefully without blocking the entire UI [cite:source1].
- **Exclusion:** This overhaul focuses on performance and architecture; it does not include a redesign of the visual styling or branding.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Navigating from the dashboard to any sub-page (Order, Worker, Product) keeps the sidebar and header static without any flicker.
- [ ] Order detail queries no longer fetch large JSON blobs unless the 'Raw Data' view is active.
- [ ] The dashboard 'Back' button supports browser back-forward caching, resulting in instant navigation.
- [ ] The 12-second timeout for missing data is mitigated via parallel background tasks that do not block initial page rendering.
- [ ] Replicated local storage utilities are removed and replaced with a single, unified caching hook used across all three main dashboard sub-directories.
- [ ] Page-load loading states are only visible on the first-ever visit to a page, not on subsequent navigations within the same session if data exists.

# Structural Navigation & Performance Foundation

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Admin users experience significant friction when navigating the dashboard due to full-page UI refreshes, sequential data waterfalls that slow down page loads, and redundant loading spinners that appear even when data is cached [cite:source1, source2, source3].
- **Business Goal:** Improve operational efficiency for admin staff by providing a fluid, "app-like" experience where navigation is near-instant and data-heavy pages load without blocking UI interactions.
- **Hypothesis:** By implementing a shared layout shell and parallelizing backend data requests, we will eliminate UI flickering and reduce perceived latency by at least 40% [cite:source1, source2].
- **Success Metrics:**
    - Zero full-page UI remounts when navigating between dashboard sub-pages.
    - 100% elimination of "loading-over-cache" flickers when returning to previously viewed orders.
    - Reduction in P95 data retrieval time for order details by parallelizing internal queries.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Order Review**
    - **User Intent:** An admin needs to quickly check three different orders in sequence to verify shipping details.
    - **Desired Experience:** As the user clicks from the list to an order, the sidebar and header remain static while only the content area updates. When they hit "Back," the dashboard list is immediately visible without a loading spinner because the browser's native cache is preserved [cite:source1, source5].
- **Scenario: Managing Worker Assignments**
    - **User Intent:** A manager is navigating between the wages dashboard and individual worker profiles.
    - **Desired Experience:** Instead of a full-page white flash and a 12-second hang for external data, the system fetches internal database records in parallel, showing the core profile immediately while external Shopify previews load in the background without blocking the UI [cite:source4, source6].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The dashboard must utilize a persistent layout shell that hosts the sidebar and header, ensuring they do not re-render during navigation [cite:source1].
- **Requirement 2:** Data retrieval for complex entities (e.g., Orders) must execute sub-queries (items, timeline, details) simultaneously to minimize wait time [cite:source2].
- **Requirement 3:** Navigation between views must support soft-navigation and the browser's back-forward cache (bfcache) to enable instant page returns [cite:source5].
- **Requirement 4:** The UI must display existing cached data immediately upon navigation, only showing background refresh indicators rather than a full-page loading state [cite:source3].
- **Requirement 5:** External data timeouts (e.g., third-party previews) must not block the display of locally available primary data [cite:source4].

---

## 4. Constraints & Guardrails
- **Architecture Scope:** This solution focuses on routing and fetch parallelization; it does not include a full redesign of the database schema or a migration to a new caching library (which are reserved for a full overhaul).
- **State Persistence:** Sidebar scroll position and active tab states must be maintained during navigation between sub-pages.
- **Network Impact:** While backend calls are parallelized, we must ensure we do not exceed database connection pool limits during high-concurrency periods.
- **Fallback UX:** If parallel data fetching fails for a sub-component (e.g., the timeline), the primary data (e.g., order details) must still be rendered.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Navigation between `/dashboard` and `/dashboard/orders/[id]` does not cause the sidebar to flash or reset its scroll position [cite:source1].
- [ ] When navigating to a recently viewed order, the data from the local cache is visible before any "loading" indicator appears [cite:source3, source8].
- [ ] Sequential waterfalls in the order retrieval process are replaced by concurrent requests, reducing total API response time [cite:source2].
- [ ] The "Back" button in the browser or on the page restores the previous view instantly without triggering a fresh network request for the list view [cite:source5].
- [ ] Loading a page with missing external metadata (e.g., Shopify previews) no longer hangs the entire page for 10+ seconds [cite:source4].

# Tactical Latency & UX Patch

## 1. Context & Objectives

- **Problem Statement:** Admin users experience significant delays (up to 12+ seconds) when viewing order details and face jarring UI flickers and slow "Back" button performance due to inefficient API sequencing and non-standard navigation patterns.
- **Business Goal:** Improve operational efficiency for admin staff by making order management and worker navigation feel instantaneous and reliable.
- **Hypothesis:** By parallelizing backend data retrieval and correcting navigation hooks, we can eliminate the most visible performance bottlenecks without a full architectural refactor.
- **Success Metrics:**
    - API response time for order details reduced by at least 30% through parallelization.
    - Eliminate the 12-second "stall" for orders not yet synced from Shopify.
    - 0% occurrence of full-page loading spinners when valid cached data exists in local storage.

---

## 2. User Scenarios

- **Scenario: Rapid Order Review**
    - **User Intent:** An admin needs to quickly check the timeline and item list of a specific order to resolve a customer query.
    - **Desired Experience:** Upon clicking the order, the UI displays the item list and timeline concurrently rather than waiting for each piece of data to load one after the other [cite:source1]. The data appears quickly enough that the user doesn't lose focus.

- **Scenario: Seamless Dashboard Navigation**
    - **User Intent:** An admin navigates from the Wages dashboard to a worker's profile and then attempts to return to the dashboard using the browser's back button.
    - **Desired Experience:** The dashboard should reappear instantly without a full reload or a "loading shell" flash, as the system should utilize the browser's back-forward cache (bfcache) rather than forcing a route replacement [cite:source3].

- **Scenario: Re-visiting Recent Data**
    - **User Intent:** A user clicks back into an order they viewed 30 seconds ago.
    - **Desired Experience:** The page displays the previous version of the order data immediately from local storage [cite:source5]. No "loading spinner" appears unless the system specifically identifies that a background refresh is required, preventing the jarring UI flicker currently observed [cite:source4].

---

## 3. Functional Requirements

- **Requirement 1: Concurrent Backend Fetching.** The system must retrieve order headers, line items, and timeline events simultaneously rather than in sequence to reduce total latency [cite:source1].
- **Requirement 2: Short-Circuit Shopify Timeouts.** The excessive 12-second timeout for external preview fetches must be significantly reduced or moved to a non-blocking background process [cite:source2].
- **Requirement 3: Standard Link Navigation.** Sidebar and back-button interactions must use standard navigation components that preserve browser history rather than replacing the current entry [cite:source3].
- **Requirement 4: Cache-First Loading Logic.** Pages utilizing local storage must check for existing data before triggering a global loading state to prevent unnecessary UI flickering [cite:source4][cite:source5].

---

## 4. Constraints & Guardrails

- **Tactical Scope:** This solution must not alter the underlying dashboard architecture (e.g., no migration to shared `layout.tsx` files), which is reserved for larger structural refactors.
- **Data Integrity:** Fetching data in parallel must not bypass existing permission checks or database security rules.
- **No Database Schema Changes:** This patch must work within the current database structure, including the existing use of large JSONB columns.
- **Preserve Caching Logic:** The existing `sessionStorage` utility functions should be maintained but utilized more intelligently to manage UI states [cite:source5].

---

## 5. Acceptance Criteria

- [ ] The order details API route executes all sub-queries (items, timeline, details) in parallel [cite:source1].
- [ ] Navigating back from an order or worker profile to the dashboard results in an instant browser history transition without a full page remount [cite:source3].
- [ ] The "loading" spinner on the order page is suppressed if valid data for that order ID is found in `sessionStorage` [cite:source4][cite:source5].
- [ ] Requests for non-existent orders return a "not found" state in under 3 seconds, regardless of Shopify's external response time [cite:source2].
- [ ] All existing sidebar navigation remains functional but no longer uses `router.replace` for standard view transitions [cite:source3].

# Event-Driven Sync & Control

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current synchronization process relies on fetching 10 years of historical data to detect changes, frequently exceeding 12-second timeouts [cite:source4, source5]. This reliance exists because webhooks do not update the manufacturing workflow [cite:source1] and admins lack local controls to manage order status [cite:source2].
- **Business Goal:** Reduce operational latency and system overhead by transitioning from "polling for discovery" to an event-reactive model with active administrative oversight.
- **Hypothesis:** By implementing direct webhook propagation and bi-directional UI controls, the system can eliminate broad historical lookbacks, significantly reducing server load and improving data accuracy.
- **Success Metrics:**
    - 100% reduction in sync timeouts during routine operations.
    - Average time from Shopify cancellation to internal status update reduced to <5 seconds.
    - 0% of local manual cancellations overwritten by background sync processes.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-Time Order Cancellation**
    - **User Intent:** An admin sees a customer has canceled an order on Shopify and needs to halt manufacturing immediately.
    - **Desired Experience:** Instead of waiting for a manual or scheduled polling cycle that may take minutes or time out [cite:source5], the Shopify webhook automatically triggers an update to the manufacturing table [cite:source1]. The order status changes to "Canceled" in the internal dashboard within seconds, preventing wasted material.

- **Scenario: Direct Dashboard Management**
    - **User Intent:** An admin identifies a production issue and needs to cancel an order directly from the internal dashboard.
    - **Desired Experience:** The admin clicks a "Cancel Order" button next to the order [cite:source2]. The system prompts for confirmation, updates the internal status, and immediately sends a command to Shopify to sync the cancellation status back to the source of truth [cite:source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must propagate incoming Shopify webhooks directly to manufacturing-specific data tables, bypassing the need for a full synchronization cycle to reflect status changes [cite:source1].
- **Requirement 2:** Implement a "Cancel Order" action within the order detail and list views [cite:source2].
- **Requirement 3:** Establish bi-directional synchronization that allows internal status changes (like cancellations) to be pushed back to the Shopify API [cite:source3].
- **Requirement 4:** Transition primary data fetching from a historical time-window (10-year lookback) to a delta-based approach using the last successful sync timestamp [cite:source4, source6].
- **Requirement 5:** Implement optimistic UI updates for manual actions, ensuring the interface reflects the user's change immediately while the back-sync to Shopify completes.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Integrity:** Manual internal status changes must be protected from being overwritten by subsequent Shopify syncs unless the Shopify status has also changed [cite:source4].
- **API Limits:** Bi-directional sync back to Shopify must adhere to Shopify GraphQL rate limits to prevent service throttling.
- **Conflict Resolution:** If a change occurs in both Shopify and the internal dashboard simultaneously, the Shopify state remains the authoritative source of truth.
- **Scope Limitation:** This feature focuses on Order status (Cancellations/Updates); inventory level synchronization is out of scope for this phase.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Webhook events for order cancellation update the manufacturing table without requiring a manual refresh.
- [ ] A "Cancel" button is visible and functional for active orders in the admin dashboard.
- [ ] Performing a cancellation in the dashboard successfully updates the corresponding order status in the Shopify admin panel.
- [ ] Historical sync requests no longer default to a 10-year window, utilizing a dynamic timestamp instead.
- [ ] The 12-second timeout error is no longer encountered during standard background synchronization.
- [ ] Admin users receive a clear success/failure notification when performing a manual sync-back action.

# Dynamic Delta Sync Engine

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current order sync process is forced to scan 10 years of historical data to identify changes [cite:source1]. This volume of data frequently exceeds the 12-second processing limit, causing sync failures and data delays [cite:source2].
- **Business Goal:** Ensure the manufacturing dashboard reflects the latest Shopify order states (cancellations, edits, status changes) with near-zero latency.
- **Hypothesis:** Moving from a time-window approach to a change-tracking (delta) approach will reduce the data payload per sync by >95%, eliminating timeouts.
- **Success Metrics:**
    - 0% occurrence of 12-second sync timeouts during normal operations.
    - Average sync completion time reduced to < 2 seconds.
    - 100% accuracy in capturing Shopify order cancellations within one polling cycle.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Seamless Background Update**
    - **User Intent:** An administrator is managing the production queue and needs to see if any orders were recently canceled in Shopify.
    - **Desired Experience:** The system performs a "delta check" every minute. Because it only asks Shopify for orders modified in the last 60 seconds [cite:source4], the update is instantaneous. The admin sees a cancellation badge immediately without ever seeing a "Syncing..." spinner or a timeout error.

- **Scenario: Recovery After Downtime**
    - **User Intent:** After a weekend of high sales volume, the admin opens the dashboard on Monday morning.
    - **Desired Experience:** The system identifies the last successful sync timestamp stored in the application state [cite:source3]. It automatically requests only the orders modified since that specific time. Even with two days of data, the payload is manageable and the manufacturing tables are normalized and ready within seconds [cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must record and persist the timestamp of the last successful Shopify synchronization.
- **Requirement 2:** Order synchronization must transition from using "Creation Date" filters to "Last Modified" filters when querying external data.
- **Requirement 3:** The system must automatically calculate the required delta window based on the current time and the last successful sync record.
- **Requirement 4:** A manual "Force Full Resync" option must be provided to allow users to override the delta logic in case of data discrepancies.
- **Requirement 5:** The system must handle "large deltas" (e.g., after long periods of inactivity) by paginating results rather than extending the timeout window.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Data Integrity:** The delta sync must never overwrite internal manufacturing notes or custom states not present in Shopify.
- **API Limits:** The polling frequency must remain within Shopify's GraphQL rate limits.
- **Scope Limitation:** This solution optimizes the *pulling* of data; it does not implement *pushing* actions (like manual cancellation buttons) back to Shopify [cite:source5].
- **Performance:** Any individual delta request must complete within a 5-second window to provide a buffer against the hard 12-second system limit [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The hardcoded 10-year lookback filter is removed from the synchronization logic.
- [ ] The system successfully stores and retrieves a 'last_sync' timestamp from the internal state table.
- [ ] A Shopify order modified 1 minute ago is successfully captured in a delta sync cycle.
- [ ] The dashboard remains responsive and does not trigger timeout warnings during a sync operation.
- [ ] The manual "Force Resync" button successfully triggers a full historical scan if selected by the user.

# Adaptive Polling Corrective

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current Shopify sync process ignores the 90-day administrative window and forces a 10-year lookback [cite:source1], resulting in massive data payloads that frequently exceed the 12-second timeout limit [cite:source2].
- **Business Goal:** Restore system reliability and responsiveness for order management by ensuring the sync process operates within defined performance parameters.
- **Hypothesis:** By correcting the hardcoded lookback logic to respect the 90-day window, the reduced data volume will allow syncs to complete reliably within the 12-second window, improving dashboard performance.
- **Success Metrics:**
    - Zero occurrences of the 12-second timeout during standard background syncs [cite:source2].
    - Sync payload size reduced by >90% for long-standing Shopify stores.
    - 100% alignment between the requested sync window in the admin and the actual data fetched.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Routine Order Monitoring**
    - **User Intent:** An administrator opens the dashboard to check recent order arrivals and status updates.
    - **Desired Experience:** The dashboard should refresh status data quickly. The background sync process should complete silently and successfully without triggering "slow mode" or timeout warnings that currently plague the interface [cite:source2].
- **Scenario: External Cancellation Tracking**
    - **User Intent:** The user relies on the system to detect when an order has been cancelled in Shopify, as there are no manual 'Cancel' buttons in the local UI [cite:source3].
    - **Desired Experience:** The system should successfully find and reflect the cancellation within the 90-day lookback window. The sync should be efficient enough that it doesn't block the user's ability to continue managing manufacturing states for other orders [cite:source5].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must use the configured administrative sync window (default 90 days) as the primary filter for all standard order fetch requests.
- **Requirement 2:** The backend must explicitly remove any hardcoded overrides that force a lookback period greater than the requested window [cite:source1].
- **Requirement 3:** The synchronization logic must continue to map Shopify status fields (e.g., cancellations) to the local database to ensure data parity for recent orders [cite:source4].
- **Requirement 4:** For manual 'forced syncs', the system must still allow for an extended timeout (up to 60 seconds) while maintaining the 90-day window to handle large batches of recent data [cite:source2].

---

## 5. Constraints & Guardrails
- **Polling Architecture:** This solution must work within the existing manual polling/read-only architecture and should not introduce new bi-directional sync or webhook dependencies [cite:source3].
- **Data Integrity:** The fix must not alter the mapping logic that ensures Shopify remains the source of truth for order statuses [cite:source4].
- **No UI Changes:** This is a logic-only correction; no changes should be made to the dashboard layout or existing 'Confirm Order' buttons [cite:source5].
- **Scope Exclusion:** Transitioning to a delta-sync model based on specific timestamps or implementing event-driven webhooks is out of scope for this small-sized corrective.

---

## 6. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The sync request sent to the external data service correctly reflects the window (e.g., 90 days) defined in the system settings.
- [ ] Standard background syncs no longer trigger the 12,000ms AbortController timeout [cite:source2].
- [ ] Orders older than 90 days are excluded from the sync payload unless a specific manual override is used.
- [ ] Status updates (like 'cancelled' or 'archived') for orders within the 90-day window continue to propagate correctly from the external source [cite:source4].
- [ ] No regressions are introduced to the manufacturing state management ('Confirm Order' flow) [cite:source5].

# Verified Production Guard

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Manufacturing workers are currently able to scan and progress garments through production stages even after the parent order has been cancelled or deleted [cite:source1, source2]. This occurs because current validation logic is decentralized and ignores order-level status, relying on potentially stale local data [cite:source2].
- **Business Goal:** Minimize material and labor waste by ensuring 100% accuracy in production eligibility at the point of action.
- **Hypothesis:** By implementing a centralized validation utility combined with a mandatory real-time API check, we can block all invalid production activity even when the mobile client is out of sync with the backend [cite:source6].
- **Success Metrics:**
    - 0% production stage updates recorded for orders with a 'cancelled' status [cite:source4].
    - 100% of scanning attempts for items belonging to purged orders are successfully blocked.
    - 100% of manual 'Work' actions on the Item Detail screen are disabled for invalid orders [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Scanning a Stale Local Item**
    - **User Intent:** A worker scans a garment tag to start the 'Stitching' stage [cite:source5].
    - **Desired Experience:** Even if the mobile app hasn't synced in hours and thinks the order is active, the system performs a quick background check. If the backend reports the order was cancelled 10 minutes ago, the scan is rejected immediately with a clear explanation, preventing the worker from starting work [cite:source6].

- **Scenario: Attempting Manual Progression on Cancelled Item**
    - **User Intent:** A worker opens a specific item's detail page to manually move it to 'Quality Control' [cite:source3].
    - **Desired Experience:** The system evaluates the parent order status using the centralized validation logic [cite:source7]. The 'Move to QC' button is disabled or hidden, and a status banner informs the worker that the order is no longer active [cite:source4].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must implement a centralized validation service to determine if an item is eligible for production based on its parent order status [cite:source7].
- **Requirement 2:** Every scanning event must trigger a mandatory remote verification check to the backend to confirm order validity [cite:source6].
- **Requirement 3:** The system must block the transition of any manufacturing item if the parent order status is anything other than 'confirmed' or 'inManufacturing' [cite:source4].
- **Requirement 4:** All manual action triggers (buttons, menus) on item detail screens must be dynamically disabled based on the order's validity [cite:source3].
- **Requirement 5:** The application must display a specific error notification when an action is blocked due to order cancellation (e.g., "Action Blocked: Order #123 has been cancelled").

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Performance:** The remote verification check during scanning should not add more than 300ms of latency to the scanning experience.
- **Offline Behavior:** If the remote check fails due to no connectivity, the system must fallback to local data but mark the action as "Pending Verification" or block it entirely if the local status is 'cancelled'.
- **Data Scope:** Verification checks should only focus on order status; full item re-syncs are out of scope for this specific guard.
- **User Access:** Blocking logic must apply to all worker roles regardless of permissions [cite:source1].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Scanning a garment from a cancelled order triggers an immediate 'Blocked' notification [cite:source2].
- [ ] The 'Start Work' or 'Complete Stage' buttons are non-functional for items belonging to cancelled orders [cite:source3].
- [ ] Validation logic correctly identifies all invalid order states (e.g., 'cancelled', 'deleted') [cite:source4].
- [ ] The remote verification check successfully overrides stale local data that shows an order as 'active' [cite:source6].
- [ ] Centralized validation utility is used by both the Scanner and Item Detail screens to ensure consistent behavior [cite:source7].
- [ ] Error messages clearly distinguish between an 'Item' issue and an 'Order' cancellation issue.

# Centralized Workflow Lockdown

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The mobile application currently allows workers to scan and manually progress garments through production stages even after the parent order has been cancelled, leading to significant material and labor waste [cite:source1, source2].
- **Business Goal:** Minimize "ghost production" waste by ensuring that manufacturing activity is strictly limited to active, valid orders.
- **Hypothesis:** By centralizing validation logic into a shared utility that checks local order status, we can consistently block invalid production actions across both scanning and manual interfaces without increasing network latency [cite:source5, source6].
- **Success Metrics:**
    - 100% of interaction attempts on cancelled items are successfully blocked in the mobile UI.
    - Zero reports of "Status Mismatch" errors from the backend resulting from mobile syncs.
    - No increase in scanning latency for workers in high-volume environments.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Preventative Scanning Guard**
    - **User Intent:** A floor worker attempts to scan a physical garment to start a production stage.
    - **Desired Experience:** If the order was cancelled by the customer, the app immediately alerts the worker with a clear "Order Cancelled" notification and does not add the item to their task queue. This prevents the worker from starting work that is no longer needed [cite:source1].
- **Scenario: Mid-Workflow Interruption**
    - **User Intent:** A worker has an item open in the detail view and attempts to manually tap "Complete Stage."
    - **Desired Experience:** If the order status updated to 'cancelled' during the worker's shift, the system blocks the manual transition. The worker receives an instruction to return the item to the supervisor, ensuring the workflow stops immediately even for items already in progress [cite:source2].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must implement a centralized validation utility to determine if a manufacturing item is "workable" based on its parent order status [cite:source6].
- **Requirement 2:** The scanner must intercept barcode events and block item acquisition if the local order status is 'cancelled' or 'deleted' [cite:source3, source4].
- **Requirement 3:** Manual action buttons (e.g., stage progression, assignment) must be disabled or hidden when an item belongs to a non-active order [cite:source2].
- **Requirement 4:** All validations must utilize the existing locally available data to ensure the lockdown works in offline or low-connectivity manufacturing environments [cite:source4].
- **Requirement 5:** Provide a high-visibility user alert (e.g., an error modal or snackbar) whenever an action is blocked due to order status.

---

## 4. Constraints & Guardrails
- **Data Consistency:** The solution must rely on the existing normalized data layer; adding new network requests during the scan-validation loop is out of scope to maintain performance [cite:source4].
- **Permitted Statuses:** The lockdown must NOT block items from orders in 'confirmed' or 'inManufacturing' statuses [cite:source3].
- **Offline Resilience:** Validation logic must function correctly even when the device is not actively connected to the internet, provided the local data was previously synced.
- **Exclusions:** This solution does not address the frequency of data syncs; it only ensures that if the local data says 'cancelled', the app enforces that state.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A shared validation utility is implemented and used by both the Scanner and Item Detail screens [cite:source5].
- [ ] Attempting to scan a barcode for an item with a 'cancelled' status triggers an error alert [cite:source1].
- [ ] Stage transition buttons in the Item Detail screen are non-functional for items from cancelled orders [cite:source2].
- [ ] All order-status checks are performed using local state, adding less than 50ms to the interaction loop [cite:source4].
- [ ] The user interface provides a specific message indicating the order is cancelled, rather than a generic error.

# Quick Scanner Guard for Cancelled Orders

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The mobile application allows workers to scan and process garments even when the parent order has been cancelled, leading to significant material waste and unnecessary labor [cite:source2].
- **Business Goal:** Reduce manufacturing overhead by ensuring that production effort is only expended on active, valid orders.
- **Hypothesis:** By injecting a status check at the primary scanning entry point, we can block the majority of erroneous production starts without requiring a full system redesign [cite:source1].
- **Success Metrics:**
    - 100% of scans for items from cancelled orders are blocked at the scanner interface.
    - No increase in scanning response time (latency) for workers.
    - Reduction in "ghost production" reports from the manufacturing floor.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Prevented Acquisition of Cancelled Item**
    - **User Intent:** A manufacturing worker scans a garment tag to begin their assigned stage (e.g., stitching).
    - **Desired Experience:** Upon scanning, the system identifies that the item's parent order is marked as 'cancelled' in the local database [cite:source3]. The app immediately stops the acquisition process and displays a clear message to the worker that this order is no longer active, preventing them from performing any work.

- **Scenario: Seamless Processing of Active Items**
    - **User Intent:** A worker scans a garment tag for an active, valid order.
    - **Desired Experience:** The scanner performs its validation check instantly using local data [cite:source3]. Since the order status is 'confirmed' or 'inManufacturing', the item is processed normally without the worker experiencing any lag or additional steps compared to the current workflow.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must intercept the barcode scanning event before any item state changes occur [cite:source1].
- **Requirement 2:** The system must evaluate the `orderStatus` property of the scanned item against a list of blocked states (specifically 'cancelled') [cite:source4].
- **Requirement 3:** The validation must utilize locally available data to ensure the check functions in low-connectivity areas and maintains high performance [cite:source3].
- **Requirement 4:** When a scan is blocked due to order status, the system must provide immediate haptic or visual feedback to the worker.
- **Requirement 5:** The system must prevent the worker from navigating to the item detail screen if the scanner-level check fails.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Local Data Only:** This solution must not trigger a network request during the scan to avoid latency; it relies on the existing data synchronization window [cite:source3].
- **Entry Point Specific:** This intervention is limited to the scanner interface; manual stage transitions within an already-opened item detail view are out of scope for this 'Small' size implementation.
- **Minimal UI Impact:** No new UI screens should be created; use existing alert or notification patterns to inform the user of a blocked scan.
- **Non-Interference:** The new check must not interfere with existing validations (e.g., user role permissions or item assignment) [cite:source2].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] Scanning a barcode associated with a 'cancelled' order status results in a block and an error message [cite:source4].
- [ ] The system does not allow the item to transition to 'Work in Progress' (WIP) if the order is cancelled.
- [ ] Valid orders (e.g., 'confirmed') can still be scanned and processed with zero perceived delay.
- [ ] The scanner remains functional and performant even when the local database contains a high volume of items.
- [ ] The worker receives a clear explanation (e.g., "Order Cancelled - Do Not Process") when a scan is rejected.

# Edge-Native Event Mesh

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current system relies on periodic polling with a restrictive 120-day lookback window, causing significant sync latency and forcing a trade-off between performance and data accuracy [cite:source2, source5].
- **Business Goal:** Achieve near-instant parity between Shopify order states and the internal dashboard to improve operational responsiveness.
- **Hypothesis:** Migrating to an edge-native event mesh will eliminate the need for the 1-minute sync throttle and the "sync-on-access" pattern, resulting in a more resilient and fresh data layer [cite:source4, source5].
- **Success Metrics:**
    - **Sync Latency:** Reduction in the time from a Shopify update to dashboard visibility from >60 seconds to <5 seconds.
    - **Data Depth:** Successful processing of order updates for records older than 120 days without performance degradation [cite:source2].
    - **Reliability:** 100% successful validation of incoming Shopify signals using established security patterns [cite:source3].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Real-time Order Cancellation**
    - **User Intent:** A customer service representative cancels an order in Shopify and expects it to disappear or update immediately in the admin dashboard.
    - **Desired Experience:** Instead of waiting for a manual refresh or the 1-minute throttle to expire [cite:source4], the dashboard receives a push update via the Edge mesh, reflecting the "Cancelled" status within seconds of the action being taken in Shopify.

- **Scenario: Management of Aging Orders**
    - **User Intent:** An administrator needs to update a specialized order that was placed 150 days ago.
    - **Desired Experience:** Since the system is now event-driven, the 120-day lookback bottleneck is removed [cite:source2]. When the admin modifies the order in Shopify, the system processes the specific event regardless of how old the order is, ensuring historical records remain accurate without requiring a full system-wide sync [cite:source1].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must implement globally distributed intake points to receive and validate incoming Shopify lifecycle events [cite:source3].
- **Requirement 2:** Data updates must be processed atomically, ensuring that event-driven changes are merged into the existing relational structure without data loss [cite:source5].
- **Requirement 3:** The existing "sync-on-access" polling logic must be deprecated and replaced by a low-frequency maintenance sync used only for reconciliation [cite:source4].
- **Requirement 4:** The architecture must support filtering and routing events based on order age, allowing for the bypass of the legacy 120-day lookback filter [cite:source2].
- **Requirement 5:** All incoming event payloads must be cryptographically verified against a shared secret before processing to ensure authenticity [cite:source3].

---

## 4. Constraints & Guardrails
- **Security:** Every incoming event must undergo HMAC header verification; unverified payloads must be rejected immediately to prevent spoofing [cite:source3].
- **Consistency:** Event processing must handle out-of-order delivery from Shopify to ensure the final state in the database matches the latest Shopify reality.
- **Performance:** Edge processing must not introduce more than 200ms of overhead before acknowledging the event to the external provider.
- **Scope:** This solution replaces the primary sync mechanism but does not eliminate the need for an initial bulk import for new store connections.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] The dashboard reflects a Shopify order status change in less than 5 seconds without a page reload.
- [ ] Orders older than 120 days are successfully updated via events, bypassing the legacy lookback window [cite:source2].
- [ ] The system rejects any event payload that fails HMAC verification [cite:source3].
- [ ] The 1-minute sync throttle is removed, and background polling frequency is reduced by at least 90% [cite:source4].
- [ ] Concurrent updates from multiple events for the same order are handled without creating duplicate or conflicting records.

# Hybrid Real-time Orchestrator

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current reliance on wide-window polling (120 days) creates a significant lag between Shopify updates and dashboard visibility, leading to operational friction when orders are cancelled or edited [cite:source1, source2].
- **Business Goal:** Enable real-time order visibility and state management to ensure warehouse and admin staff are always working with the most current order data.
- **Hypothesis:** By moving to a webhook-triggered orchestration model, we can reduce the global polling window to 24 hours without losing data accuracy, resulting in faster dashboard load times and immediate order updates [cite:source1].
- **Success Metrics:**
    - **Latency Reduction:** Average time from Shopify order update to admin dashboard reflection drops below 10 seconds.
    - **Payload Optimization:** Reduction in the volume of data fetched during standard background syncs by ~90% [cite:source2].
    - **Operational Accuracy:** Zero reported cases of "stale" order data (e.g., fulfilling a cancelled order) due to sync lag.

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution.*

- **Scenario: Real-time Cancellation Handling**
    - **User Intent:** A customer cancels an order on Shopify, and the admin needs to see this immediately to stop fulfillment.
    - **Desired Experience:** Within seconds of the cancellation on Shopify, the admin dashboard updates the status of that specific order. The admin does not need to manually trigger a full refresh or wait for a 120-day polling cycle to catch the change [cite:source1].

- **Scenario: Efficient Morning Start**
    - **User Intent:** An administrator opens the dashboard in the morning to view the last 24 hours of activity.
    - **Desired Experience:** The dashboard loads significantly faster because the background "safety sync" only processes the last 24 hours of changes [cite:source2], while all specific order edits from overnight were already pushed to the database via real-time triggers.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do.*

- **Requirement 1:** The system must listen for and capture Shopify webhooks for `orders/create`, `orders/updated`, and `orders/cancelled` [cite:source5].
- **Requirement 2:** Upon receiving a valid webhook, the system must trigger a targeted synchronization for only the affected Order ID using the existing retrieval logic [cite:source4].
- **Requirement 3:** The global background polling window must be reduced from 120 days to 24 hours to serve as a high-performance safety net [cite:source2].
- **Requirement 4:** Incoming updates must be merged into the existing relational database while preserving any local status changes or workflow flags set within the admin tool [cite:source6].
- **Requirement 5:** The system must verify the authenticity of every incoming webhook using standard secure handshake protocols [cite:source5].
- **Requirement 6:** The system must maintain the existing 1-minute throttle for global syncs to prevent API rate limiting, while allowing webhook-triggered individual syncs to bypass this throttle [cite:source3].

---

## 4. Constraints & Guardrails

- **Sync Consistency:** The system must use the same data normalization and merging logic for both webhook-triggered syncs and global polling syncs to avoid data drift [cite:source6].
- **Reliability:** If a webhook fails to process, the 24-hour safety polling window must be able to recover the missing state during the next refresh.
- **Data Integrity:** No existing local workflow data (e.g., internal notes or custom statuses) should be overwritten by the Shopify sync [cite:source6].
- **Scope Limitation:** Full replacement of the polling architecture with an event-only mesh is out of scope; this is a hybrid model for safety.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete.*

- [ ] The dashboard reflects a Shopify order cancellation within 15 seconds of the event.
- [ ] Background sync operations process no more than 24 hours of data by default.
- [ ] Webhooks from unauthorized sources are identified and rejected without processing [cite:source5].
- [ ] An individual order sync updates all related relational tables (orders, line items, customers) correctly [cite:source6].
- [ ] System load during peak webhook activity does not impact dashboard responsiveness for other users.
- [ ] Manual "Force Sync" functionality remains available but defaults to the new, shorter lookback window.

# Direct Webhook Bridge

## 1. Context & Objectives

- **Problem Statement:** The administration dashboard currently relies on a "sync-on-access" polling pattern with a 1-minute throttle and restrictive lookback windows [cite:source4, source6]. This results in significant latency where order updates, such as cancellations, are not reflected in real-time [cite:source5].
- **Business Goal:** Transition the platform from a reactive polling model to a proactive, event-driven architecture for order management.
- **Hypothesis:** By implementing direct webhook handlers, we can bypass the 120-day lookback bottleneck and the sync-on-access delay, providing users with an always-current view of order statuses [cite:source5, source6].
- **Success Metrics:**
    - Reduction in order status update latency from minutes/hours to under 10 seconds.
    - 0% increase in database lock contention during high-volume webhook events.
    - Successful processing of 100% of verified Shopify webhook payloads.

---

## 2. User Scenarios

- **Scenario: Immediate Cancellation Awareness**
    - **User Intent:** An operations manager needs to stop production on an order as soon as it is cancelled in Shopify.
    - **Desired Experience:** When an order is marked as 'Cancelled' in Shopify, the internal dashboard updates its status instantly via a webhook handler. The manager sees the updated status without having to manually refresh the page or wait for the system to trigger its periodic polling routine [cite:source4, source5].

- **Scenario: Secure Automatic Order Ingestion**
    - **User Intent:** Ensure that new orders are populated in the relational database securely without manual intervention.
    - **Desired Experience:** As new orders are created in Shopify, the system receives a POST request. It automatically verifies the request's authenticity using HMAC signatures [cite:source3]. Once verified, the order data is unpacked directly into the relational tables, ensuring the dashboard is populated with fresh data while maintaining high security standards [cite:source2].

---

## 3. Functional Requirements

- **Requirement 1:** The system must expose dedicated API endpoints to receive `orders/create` and `orders/updated` webhook topics from Shopify.
- **Requirement 2:** Every incoming webhook must be validated using the Shopify HMAC signature header against the raw request body before processing [cite:source3].
- **Requirement 3:** Validated payloads must be normalized and merged directly into the relational database tables (e.g., `indubindu_orders`) [cite:source2].
- **Requirement 4:** Webhook handlers must be designed to handle idempotency, ensuring that duplicate webhook notifications do not create duplicate records or inconsistent states.
- **Requirement 5:** The system must maintain compatibility with the legacy JSON-blob state storage to ensure that the existing polling fallback can still reconcile data if needed [cite:source2].

---

## 4. Constraints & Guardrails

- **Non-Functional:** Webhook processing must complete within Shopify's required timeout window (typically 5 seconds) to avoid retries and eventual webhook suspension.
- **UX Guardrail:** Real-time updates should not cause disruptive UI jumps; the frontend should handle state updates gracefully via optimistic UI or unobtrusive notifications.
- **Data Integrity:** Webhooks must not overwrite local workflow statuses that are more advanced than the incoming Shopify state (e.g., local fulfillment status) [cite:source2].
- **Exclusion:** This implementation does not include a full background job queue (e.g., BullMQ); it is a direct bridge intended for immediate database updates.

---

## 5. Acceptance Criteria

- [ ] Incoming Shopify webhooks return a `200 OK` response immediately after signature verification and hand-off for processing.
- [ ] Requests with invalid HMAC signatures are rejected with a `401 Unauthorized` status [cite:source3].
- [ ] Order status changes (e.g., 'refunded', 'cancelled') are reflected in the relational database within 5 seconds of the Shopify event.
- [ ] The existing manual sync route (`/api/shopify/sync/route.ts`) continues to function without conflict for historical data recovery [cite:source1].
- [ ] Error logs are generated for any webhook payloads that fail normalization or database insertion.
- [ ] High-frequency updates for the same order ID are processed sequentially or via upsert to prevent race conditions.

# Real-time Sync with Integrity Guard

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** The current 24-hour sync window causes the system to 'lose track' of orders older than one day. If these orders are cancelled on Shopify, the manufacturing team continues to process them because the automated 'ghost script' incorrectly deletes records or fails to see the update [cite:source3, source5].
- **Business Goal:** Eliminate manufacturing waste and labor costs associated with 'ghost production' by ensuring 100% accuracy in cancellation detection for all items currently in the production pipeline.
- **Hypothesis:** By combining real-time webhooks with a background integrity checker that targets 'active' orders rather than 'recent' orders, we can maintain a performant 24-hour sync window without losing data integrity for long-lead items [cite:source3].
- **Success Metrics:**
    - 0% incidence of workers processing items that were cancelled >15 minutes ago on Shopify.
    - 100% reduction in manual admin-triggered syncs for the purpose of checking cancellations.
    - Elimination of hard-deletes from the manufacturing database during automated cleanup routines [cite:source2].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: The Long-Lead Cancellation**
    - **User Intent:** A customer cancels a complex, custom order that was placed 4 days ago and is currently mid-production.
    - **Desired Experience:** Although the order is older than the 24-hour sync window, the system receives a real-time webhook and immediately flags the item as 'Cancelled' in the manufacturing queue [cite:source1]. The worker sees the update on their tablet and stops work instantly, preventing material waste.

- **Scenario: The Fail-Safe Recovery**
    - **User Intent:** Ensure data consistency even if a network outage causes the system to miss a Shopify webhook.
    - **Desired Experience:** A background integrity worker periodically scans all orders currently in an 'In-Progress' state. It specifically queries Shopify for the status of these IDs [cite:source5]. If it finds an order marked 'Cancelled' that the system missed, it updates the record and notifies the production supervisor, acting as a safety net for the event-driven system.

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must update primary manufacturing tables (relational records) immediately upon receipt of a Shopify 'order/updated' or 'order/cancelled' webhook [cite:source1].
- **Requirement 2:** A background 'Integrity Guard' must be established to periodically verify the status of every order currently marked as 'active' in production, regardless of its creation date [cite:source3].
- **Requirement 3:** The existing 'ghost' cleanup logic must be transformed from a destructive deletion script into a non-destructive status verification routine [cite:source2].
- **Requirement 4:** Production queues must automatically refresh or highlight items that change to 'Cancelled' status to alert floor workers in real-time.
- **Requirement 5:** The system must maintain a log of 'Integrity Guard' corrections to help identify potential issues with webhook reliability.

---

## 4. Constraints & Guardrails
*The boundaries within which the solution must operate.*

- **Non-Destructive Data Policy:** The system must never perform a 'hard delete' of an order record once it has entered the manufacturing phase; it should only update statuses to 'Cancelled' or 'Archived' [cite:source2].
- **API Rate Limiting:** The Integrity Guard must implement intelligent batching to avoid exceeding Shopify API limits when verifying large numbers of active orders.
- **Polling Isolation:** The 24-hour window for *new* order ingestion must remain separate from the *status verification* window to maintain system performance [cite:source4].
- **Single Source of Truth:** Shopify remains the master status; the manufacturing database must always reconcile toward Shopify's state.

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] A webhook received for an order placed 10 days ago (outside the sync window) successfully updates the local status to 'Cancelled'.
- [ ] The Integrity Guard correctly identifies a cancellation that was simulated to skip the webhook layer.
- [ ] The manufacturing dashboard reflects status changes within 60 seconds of a webhook being received.
- [ ] No order items are deleted from the database by automated scripts during a full 7-day production cycle [cite:source2].
- [ ] The system handles bulk cancellation webhooks without data corruption or significant latency in the UI.
- [ ] Administrative logs show the Integrity Guard successfully running without triggering Shopify API rate limit errors.

# Relational Webhook Bridge

## 1. Context & Objectives

- **Problem Statement:** The current system relies on a broad 120-day polling window to detect order cancellations [cite:source2]. Reducing this window to 24 hours to improve performance creates a gap: cancellations for orders older than one day—common given production lead times—are missed because webhooks do not currently update the relational tables used by the manufacturing UI [cite:source1, source3].
- **Business Goal:** Enable a high-performance 24-hour polling window while maintaining 100% accuracy for order cancellations across the entire production pipeline.
- **Hypothesis:** By bridging Shopify webhooks directly to the normalized relational database, we can ensure that any cancellation event immediately updates the UI and manufacturing queues, regardless of how long ago the order was ingested.
- **Success Metrics:**
    - 0% occurrence of "ghost production" (manufacturing items that have been cancelled in Shopify) [cite:source3].
    - Reduction of manual "Force Sync" actions by administrators to reconcile order statuses.
    - Successful UI updates for cancellations on orders older than 24 hours within 60 seconds of the event.

---

## 2. User Scenarios

- **Scenario: Real-time Cancellation of Long-Lead Items**
    - **User Intent:** An administrator needs to ensure that a customer's cancellation for a custom order placed three days ago is immediately reflected on the shop floor.
    - **Desired Experience:** When the order is marked as cancelled in Shopify, the system receives a webhook. The "Relational Bridge" identifies the order in the production tables and marks it as cancelled [cite:source1]. The manufacturing team sees the item disappear from their active queue instantly, preventing wasted labor on a "ghost" item [cite:source3].

- **Scenario: Safe Maintenance of Production State**
    - **User Intent:** The system must periodically clean up old data without accidentally deleting active production items that are outside the 24-hour sync window.
    - **Desired Experience:** Because the webhook bridge keeps the relational tables accurate in real-time, the system can distinguish between an order that is simply "old" and one that is "cancelled." Automated cleanup scripts will no longer perform hard deletes of active items just because they aren't in the recent 24-hour polling cache [cite:source5].

---

## 3. Functional Requirements

- **Requirement 1:** The webhook processing logic must be extended to update the `indubindu_orders` and `indubindu_order_items` relational tables directly upon receipt of a `orders/updated` or `orders/cancelled` event [cite:source1].
- **Requirement 2:** The system must implement the same status mapping logic used in polling—checking `cancelledAt` timestamps and specific fulfillment strings—to ensure consistency between the two data sources [cite:source4].
- **Requirement 3:** Webhook-driven updates must be able to target orders that fall outside the active polling lookback period (e.g., orders 2–120 days old) [cite:source2].
- **Requirement 4:** The existing hard-delete logic in background cleanup scripts must be modified to use the relational status (updated by webhooks) as the source of truth rather than just the presence of an item in the polling cache [cite:source5].
- **Requirement 5:** Update notifications must be propagated to the frontend React hooks to trigger UI refreshes when a relational status change occurs [cite:source1].

---

## 4. Constraints & Guardrails

- **Database Integrity:** All relational table updates triggered by webhooks must be wrapped in transactions to prevent partial updates to order items.
- **Conflict Resolution:** In the event of a race condition between a webhook and a poll, the system should prioritize the most recent Shopify `updated_at` timestamp.
- **Out-of-Order Events:** The bridge must verify that a webhook event is newer than the existing database record before applying updates to prevent reverting to an older state.
- **Scope Limitation:** This solution does not replace the polling sync for new order ingestion; it specifically targets status-consistency for existing orders.

---

## 5. Acceptance Criteria

- [ ] Webhook events successfully update the `fulfillment_status` and `cancelled_at` fields in the relational Postgres tables [cite:source1].
- [ ] Cancellations for orders placed >24 hours ago are correctly reflected in the UI without a manual refresh [cite:source2].
- [ ] The mapping logic for "cancelled," "returned," and "rto" statuses is identical between the polling service and the webhook handler [cite:source4].
- [ ] Cleanup scripts no longer delete active production items that are missing from the 24-hour polling cache but still present in the relational database [cite:source5].
- [ ] System logs confirm that webhooks are successfully bypassing the legacy JSONB-only update path for all incoming Shopify events [cite:source1].

# Segmented Polling Sync

## 1. Context & Objectives
*Define the purpose of this initiative and what constitutes a successful outcome from a business and user perspective.*

- **Problem Statement:** Reducing the Shopify sync window to 24 hours to improve performance inadvertently prevents the system from detecting cancellations for orders older than one day, leading to wasted production effort on cancelled items [cite:source1].
- **Business Goal:** Optimize synchronization performance by minimizing the volume of data fetched from Shopify while ensuring production data integrity is never compromised.
- **Hypothesis:** By separating the discovery of new orders from the status tracking of active orders, we can achieve high performance without the "ghost production" risks associated with a narrow sync window [cite:source2].
- **Success Metrics:**
    - 0% "ghost production" instances where workers process orders cancelled more than 24 hours ago.
    - 80%+ reduction in the number of orders queried during standard background syncs compared to the legacy 120-day window [cite:source4].
    - Successful prevention of accidental "ghost item" deletions for orders in the manufacturing pipeline [cite:source5].

---

## 2. User Scenarios
*Narrative journeys that describe how a person interacts with the solution. Focus on the experience, not the interface.*

- **Scenario: Efficient Daily Sync**
    - **User Intent:** As a system administrator, I want the dashboard to update quickly with the latest orders from Shopify.
    - **Desired Experience:** The system periodically polls Shopify using a narrow 24-hour window. This ensures that new customer orders appear in the manufacturing queue within minutes, while keeping the system responsive by avoiding heavy historical data transfers [cite:source2].

- **Scenario: Late-Stage Cancellation Detection**
    - **User Intent:** As a production manager, I need to know if an order that has been in the workshop for three days is cancelled by the customer.
    - **Desired Experience:** Even though the order is 72 hours old (outside the standard 24h discovery window), the system includes this specific order ID in a targeted status check. When it detects a cancellation timestamp on Shopify, it automatically flags the order as cancelled in the workshop dashboard, preventing further labor costs [cite:source1, source3].

---

## 3. Functional Requirements
*A high-level list of what the solution must be able to do. Avoid mentioning specific code, databases, or implementation details.*

- **Requirement 1:** The system must implement a "discovery polling" window limited to the last 24 hours to ingest newly created Shopify orders [cite:source2].
- **Requirement 2:** The system must maintain a list of "active IDs" (orders currently in production status) and perform a targeted status-only poll for these specific IDs regardless of their creation date [cite:source2].
- **Requirement 3:** The targeted polling must specifically check for cancellation attributes, including cancellation timestamps and fulfillment status changes [cite:source3].
- **Requirement 4:** The automated data cleanup process must be modified to exclude any items currently flagged as being in production, even if they fall outside the 24-hour sync window [cite:source5].
- **Requirement 5:** The system must update the internal manufacturing status immediately upon detecting a cancellation during any tier of polling [cite:source1].

---

## 4. Constraints & Guardrails
- **No Webhook Reliance:** This solution must function purely through optimized polling logic and should not require any changes to or dependencies on the Shopify webhook infrastructure [cite:source2].
- **API Rate Limiting:** The targeted check for active IDs must be batched to ensure it does not exceed Shopify API rate limits, especially when production volume is high.
- **Passive Remediation:** Status updates detected via polling should follow the existing manual/passive remediation workflow rather than triggering automated destructive actions outside of the standard cancellation flow [cite:source2].
- **Data Consistency:** The solution must ensure that the targeted poll updates all relevant internal tables used by the manufacturing UI to prevent data mismatch [cite:source1].

---

## 5. Acceptance Criteria
*A checklist of conditions that must be met for the solution to be considered complete and successful.*

- [ ] New Shopify orders are successfully imported within the configured discovery window.
- [ ] An order created 48 hours ago and subsequently cancelled on Shopify is correctly marked as cancelled in the manufacturing view [cite:source1].
- [ ] Orders that are 31+ days old but still "In Production" are not deleted by background cleanup scripts [cite:source4, source5].
- [ ] The system does not attempt to poll the full 120-day history during standard periodic refreshes [cite:source4].
- [ ] Targeted status checks for active production items do not cause measurable performance degradation in the user interface.
