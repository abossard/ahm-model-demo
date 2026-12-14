targetScope = 'resourceGroup'

@description('Region of the managed Grafana dashboard resource.')
param location string

@description('Name of the managed dashboard resource.')
param dashboardName string

@description('Tags applied to the managed dashboard resource.')
param tags object

@description('Resource ID of the Log Analytics workspace queried by the dashboard.')
param logAnalyticsWorkspaceId string

@description('Name of the web Container App.')
param webContainerAppName string

@description('Name of the MCP Container App.')
param mcpContainerAppName string

@description('Name of the Foundry project bound to the hosted agent entity.')
param foundryProjectName string

@description('Name of the Foundry account.')
param foundryAccountName string

@description('Name of the Sessions storage account.')
param sessionsStorageAccountName string

@description('Name of the health model reproduced by the dashboard.')
param healthModelName string

@description('Application Insights role name emitted by the web app.')
param appRoleName string

@description('Name of the synthetic home-page availability test.')
param availabilityTestName string

@description('Name of the synthetic MCP availability test.')
param mcpAvailabilityTestName string

var generatedDashboard = string(loadJsonContent('../dashboards/core-health-model.grafana.json'))
var dashboard01 = replace(generatedDashboard, '__SUBSCRIPTION_ID__', subscription().subscriptionId)
var dashboard02 = replace(dashboard01, '__RESOURCE_GROUP__', resourceGroup().name)
var dashboard03 = replace(dashboard02, '__WORKSPACE_RESOURCE_ID__', logAnalyticsWorkspaceId)
var dashboard04 = replace(dashboard03, '__APP_ROLE_NAME__', appRoleName)
var dashboard05 = replace(dashboard04, '__WEB_APP_NAME__', webContainerAppName)
var dashboard06 = replace(dashboard05, '__MCP_APP_NAME__', mcpContainerAppName)
var dashboard07 = replace(dashboard06, '__STORAGE_ACCOUNT_NAME__', sessionsStorageAccountName)
var dashboard08 = replace(dashboard07, '__FOUNDRY_ACCOUNT_NAME__', foundryAccountName)
var dashboard09 = replace(dashboard08, '__FOUNDRY_PROJECT_NAME__', foundryProjectName)
var dashboard10 = replace(dashboard09, '__HEALTH_MODEL_NAME__', healthModelName)
var dashboard11 = replace(dashboard10, '__HOME_AVAILABILITY_TEST_NAME__', availabilityTestName)
var serializedData = replace(dashboard11, '__MCP_AVAILABILITY_TEST_NAME__', mcpAvailabilityTestName)

resource dashboard 'Microsoft.Dashboard/dashboards@2025-09-01-preview' = {
  name: dashboardName
  location: location
  tags: union(tags, {
    GrafanaDashboardTags: 'health-model,node-graph,core'
  })
  properties: {}
}

resource definition 'Microsoft.Dashboard/dashboards/dashboardDefinitions@2025-09-01-preview' = {
  parent: dashboard
  name: 'default'
  properties: {
    serializedData: serializedData
  }
}

output dashboardId string = dashboard.id
output dashboardName string = dashboard.name
output dashboardDefinitionId string = definition.id
