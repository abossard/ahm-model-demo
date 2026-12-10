# DecGenUI Application Insights report

This report contains read-only Application Insights evidence for the selected window.
It omits resource identifiers and replaces environment values when redaction is enabled.

## Query scope

| Property | Value |
|---|---|
| Generated at | 2026-12-10T07:27:29.300338Z |
| Window | 48 hours |
| Backend | workspace |
| Session filter | not applied |
| Timeline record cap | 5000 |
| Matching records | 0 |
| Redaction | enabled |

The exporter resolves the component or workspace at run time.
It does not write a subscription ID, workspace ID, app ID, resource ID, or deployment resource-group name.

## Inventory

| Telemetry | Table | Rows in window | Rows that match the lab | Sessions |
|---|---|---:|---:|---:|
| requests | `AppRequests` | 0 | 0 | 0 |
| dependencies | `AppDependencies` | 0 | 0 | 0 |
| traces | `AppTraces` | 0 | 0 | 0 |
| exceptions | `AppExceptions` | 0 | 0 | 0 |

## Matching summary

Metrics use every matching row. Timelines and message samples use the configured record cap.

| Telemetry | Records | Sessions | Operations | p50 ms | p95 ms |
|---|---:|---:|---:|---:|---:|
| requests | 0 | 0 | 0 | n/a | n/a |
| dependencies | 0 | 0 | 0 | n/a | n/a |
| traces | 0 | 0 | 0 | n/a | n/a |
| exceptions | 0 | 0 | 0 | n/a | n/a |

## HTTP status

No matching HTTP request status was available.

## Conversation and turn timelines

No matching session or operation timeline was available.

## Dependencies

No matching dependency was available.

## Logged messages

No matching trace or exception message was available.

## Custom properties

No key was available in the custom properties of the returned records.

## Live schema

- **requests:** `TenantId` (`string`), `TimeGenerated` (`datetime`), `Id` (`string`), `Source` (`string`), `Name` (`string`), `Url` (`string`), `Success` (`bool`), `ResultCode` (`string`), `DurationMs` (`real`), `PerformanceBucket` (`string`), `Properties` (`dynamic`), `Measurements` (`dynamic`), `OperationName` (`string`), `OperationId` (`string`), `OperationLinks` (`dynamic`), `ParentId` (`string`), `SyntheticSource` (`string`), `SessionId` (`string`), `UserId` (`string`), `UserAuthenticatedId` (`string`), `UserAccountId` (`string`), `AppVersion` (`string`), `AppRoleName` (`string`), `AppRoleInstance` (`string`), `ClientType` (`string`), `ClientModel` (`string`), `ClientOS` (`string`), `ClientIP` (`string`), `ClientCity` (`string`), `ClientStateOrProvince` (`string`), `ClientCountryOrRegion` (`string`), `ClientBrowser` (`string`), `ResourceGUID` (`string`), `IKey` (`string`), `SDKVersion` (`string`), `ItemCount` (`int`), `ReferencedItemId` (`string`), `ReferencedType` (`string`), `SourceSystem` (`string`), `Type` (`string`), `_ResourceId` (`string`)
- **dependencies:** `TenantId` (`string`), `TimeGenerated` (`datetime`), `Id` (`string`), `Target` (`string`), `DependencyType` (`string`), `Name` (`string`), `Data` (`string`), `Success` (`bool`), `ResultCode` (`string`), `DurationMs` (`real`), `PerformanceBucket` (`string`), `Properties` (`dynamic`), `Measurements` (`dynamic`), `OperationName` (`string`), `OperationId` (`string`), `ParentId` (`string`), `SyntheticSource` (`string`), `SessionId` (`string`), `UserId` (`string`), `UserAuthenticatedId` (`string`), `UserAccountId` (`string`), `AppVersion` (`string`), `AppRoleName` (`string`), `AppRoleInstance` (`string`), `ClientType` (`string`), `ClientModel` (`string`), `ClientOS` (`string`), `ClientIP` (`string`), `ClientCity` (`string`), `ClientStateOrProvince` (`string`), `ClientCountryOrRegion` (`string`), `ClientBrowser` (`string`), `ResourceGUID` (`string`), `IKey` (`string`), `SDKVersion` (`string`), `ItemCount` (`int`), `ReferencedItemId` (`string`), `ReferencedType` (`string`), `SourceSystem` (`string`), `Type` (`string`), `_ResourceId` (`string`)
- **traces:** `TenantId` (`string`), `TimeGenerated` (`datetime`), `Message` (`string`), `SeverityLevel` (`int`), `Properties` (`dynamic`), `Measurements` (`dynamic`), `OperationName` (`string`), `OperationId` (`string`), `ParentId` (`string`), `SyntheticSource` (`string`), `SessionId` (`string`), `UserId` (`string`), `UserAuthenticatedId` (`string`), `UserAccountId` (`string`), `AppVersion` (`string`), `AppRoleName` (`string`), `AppRoleInstance` (`string`), `ClientType` (`string`), `ClientModel` (`string`), `ClientOS` (`string`), `ClientIP` (`string`), `ClientCity` (`string`), `ClientStateOrProvince` (`string`), `ClientCountryOrRegion` (`string`), `ClientBrowser` (`string`), `ResourceGUID` (`string`), `IKey` (`string`), `SDKVersion` (`string`), `ItemCount` (`int`), `ReferencedItemId` (`string`), `ReferencedType` (`string`), `SourceSystem` (`string`), `Type` (`string`), `_ResourceId` (`string`)
- **exceptions:** `TenantId` (`string`), `TimeGenerated` (`datetime`), `ProblemId` (`string`), `HandledAt` (`string`), `ExceptionType` (`string`), `Message` (`string`), `Assembly` (`string`), `Method` (`string`), `OuterType` (`string`), `OuterMessage` (`string`), `OuterAssembly` (`string`), `OuterMethod` (`string`), `InnermostType` (`string`), `InnermostMessage` (`string`), `InnermostAssembly` (`string`), `InnermostMethod` (`string`), `SeverityLevel` (`int`), `Details` (`dynamic`), `Properties` (`dynamic`), `Measurements` (`dynamic`), `OperationName` (`string`), `OperationId` (`string`), `ParentId` (`string`), `SyntheticSource` (`string`), `SessionId` (`string`), `UserId` (`string`), `UserAuthenticatedId` (`string`), `UserAccountId` (`string`), `AppVersion` (`string`), `AppRoleName` (`string`), `AppRoleInstance` (`string`), `ClientType` (`string`), `ClientModel` (`string`), `ClientOS` (`string`), `ClientIP` (`string`), `ClientCity` (`string`), `ClientStateOrProvince` (`string`), `ClientCountryOrRegion` (`string`), `ClientBrowser` (`string`), `ResourceGUID` (`string`), `IKey` (`string`), `SDKVersion` (`string`), `ItemCount` (`int`), `SourceSystem` (`string`), `Type` (`string`), `_ResourceId` (`string`)

## Evidence boundary

- The selected window returned no matching lab rows in the four App telemetry tables.
- This result shows only what these tables returned for this window.
- It does not prove that the eval runs did not execute.
- The session and eval turn archive owns full conversation text, A2UI choices, widget state, click-only actions, screenshots, plans, and model documents.
- App Insights owns operational telemetry when the application or Foundry emits it there.
- Turn token counts, repair counts, and user-interface evidence require the application response or eval archive unless a logged property proves them.
