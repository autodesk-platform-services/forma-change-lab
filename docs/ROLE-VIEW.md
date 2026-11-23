# View as role

> **Demo branch:** role and member previews use fictional captured data only. Live capture instructions below apply to the full application on [`main`](https://github.com/autodesk-platform-services/forma-change-lab/tree/main). No Autodesk identity is impersonated or authenticated in this runtime.

**Test personas → View as role** opens a read-only preview of a project's captured role configuration. It can answer questions such as “Which folders grant Superintendent access?” or “What changes for a Project Manager in this sandbox?” without creating a saved test persona.

The preview calculates permission grants and workflow eligibility from a stored snapshot or sandbox. It does not authenticate as another Autodesk user, open another person's account, or display that person's actual files, issues, forms, submittals or other project content.

## Open a role preview

1. In **Configuration snapshots**, capture the relevant project. Include **roles, members, companies, folders, permissions, Reviews and Submittals** for the fullest preview. Read the capture warnings before relying on the result. See [Capture a baseline](USAGE.md#capture-a-baseline).
2. Open **Test personas**, then select **View as role**. You can also open **Permission simulation** and select its **View as role** tab.
3. Choose **Project configuration**: a stored snapshot or a sandbox. The initial choice is the pinned production baseline when one exists, otherwise the newest snapshot. Changing configuration starts a new role selection.
4. Choose **Role**. The list uses names in the captured project, such as Superintendent, Project Manager or BIM Coordinator when that role exists there. It does not create a role or substitute a different role name.
5. Start with **Access context → Role grants only**. Then select a captured member with that role to see the additional context that affects their access. Changing role returns to role grants only.
6. Against a sandbox, choose **Working copy vs baseline** to inspect proposed changes, or **Baseline only** to inspect its starting configuration.

The selectors submit when changed and also have explicit load/preview buttons. The resulting URL retains the configuration, role, member context and model choice, so it can be revisited in the same workspace.

## Choose the meaning of “as this role”

| Access context | Included in the preview | What remains unknown |
| --- | --- | --- |
| **Role grants only** | Selected role, Everyone grants, and grants inherited from ancestor folders; role-based workflow and manager matches. | Company, individual-member grants, other assigned roles, administrator status, product access and actual tool permissions. |
| **Captured member** | That member's company, every captured role, individual email grants, Everyone, inherited grants, project administrator flag and captured product access. | Uncaptured configuration, tool permission settings, item assignments, and the member's actual current content view. |

Roles can configure product defaults, but current members are not guaranteed to have identical access. Autodesk documents combined access for people with multiple roles and notes that changing a role does not automatically update members already in a project. Removing a role also does not remove its previously granted product access. Change Lab therefore displays captured member product levels instead of assigning one universal product level to a role. [Autodesk: Roles](https://help.autodesk.com/view/BUILD/ENU/?guid=Account_Admin_Roles).

The member table shows company, all assigned roles, administrator status and product access side by side. **View member context** opens that member's accumulated configuration preview. It does not switch the signed-in user. Nothing in this workflow saves or modifies a persona, project member or Forma permission.

## Read the results

**Folder permission preview** combines matching explicit actions on the folder and its ancestors. The **Via** column identifies the role, company, user or Everyone grant that contributes, including inherited grants. The headline counts describe folder grants; opening Files also requires product access. Autodesk documents role, company, individual and Everyone permissions, inheritance, and retention of access through other permission types when one grant is removed. [Autodesk: Manage Folder Permissions](https://help.autodesk.com/view/DOCS/ENU/?guid=Folder_Permissions).

In captured member context, a project administrator receives **Manage** on every captured folder. This follows Autodesk's documented folder administrator behavior. The project administrator flag does not cause Change Lab to manufacture product memberships: product levels remain the captured `none`, `member` or `administrator` values. [Autodesk: Manage Folder Permissions](https://help.autodesk.com/view/DOCS/ENU/?guid=Folder_Permissions).

**Tools** intentionally has two presentations:

- Role grants only shows **Not determined by role**, alongside the distribution of captured member product levels for each tool's product. These counts describe members; they are not a tool permission template or a majority-based access guarantee.
- Captured member context shows estimates from product defaults. Tool settings and item assignments are not part of this preview, so it cannot prove which issues, RFIs, forms, cost items or other records that person can see. Project administrator context adds a warning to member-level tool estimates because administrator overrides need validation in Forma.

Autodesk states that project administrators inherit the highest permission level in tools they use. Tools also have their own settings: for example, Cost Management can assign permissions by member, company or role and vary them by module. Product membership alone is therefore insufficient to reproduce the actual tool view. [Autodesk: Project Administration](https://help.autodesk.com/cloudhelp/ENU/Docs-Admin/files/Project_Administration.html), [Autodesk: Cost Management Permissions](https://help.autodesk.com/cloudhelp/ENU/Build-Cost/files/setup-cost/manage-settings/Cost_Permission_Management.html).

**Review workflow eligibility** shows configured initiators and candidate steps. **Submittal manager mapping** shows whether a configured manager mapping matches. These are eligibility checks, not lists of actual reviews or submittal items. Product, folder and tool access can still affect whether the member can use the workflow.

## Compare a sandbox and handle gaps

Working-copy previews compare folder grants and workflow eligibility against the sandbox's baseline when the required domains were captured on both sides. **Only folders that change** filters the folder comparison. A role removed from the working catalogue can remain selectable from the baseline so its role grants can still be inspected.

Missing capture domains are **unknown**, not empty and not evidence of no access. Folder access is hidden unless both folders and permissions were captured; uncaptured Reviews and Submittals have explicit coverage messages. Capture warnings, unresolved company/role identities and partial membership context remain visible.

A selected member must have the selected role in the model being previewed. Invalid selections produce an error instead of displaying another member's result. If a new working-copy member has no matching baseline context, the current preview remains available and the page reports that its baseline comparison is unavailable. Capture a complete configuration or choose a different model before treating the result as evidence.

## Preserve a requirement as a test

Role preview is temporary. To make a permission requirement repeatable, open **Test personas → New persona**, explicitly choose its company, roles, products and any required email/admin context, and save it. Then add the relevant assertion in **Regression tests** and run it against the intended snapshot or sandbox. No persona is created automatically by selecting a role or member. See [Personas and View As](USAGE.md#personas-and-view-as) and [Test](USAGE.md#test).

## Demo and live scope

Demo and live records remain scoped to their workspace. The synthetic demo needs no Autodesk credentials. Opening a role preview reads only stored configuration; it does not request a fresh live capture or write to Autodesk.

For live projects, sign in and perform a deliberate read-only capture with the hub administrator present. Capture as a project administrator where possible: the signed-in caller's permissions and capture limits can otherwise leave an incomplete view. Compare warnings and folder/permission counts with Forma before relying on the preview. See [Capture limits](LIMITATIONS.md#capture-limits) and [Security](SECURITY.md).
