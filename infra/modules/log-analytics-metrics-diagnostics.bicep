targetScope = 'resourceGroup'

@description('Log Analytics workspace that receives raw metric telemetry for the health dashboard.')
param workspaceId string

@description('Name of the web Container App.')
param webContainerAppName string

@description('Name of the MCP Container App.')
param mcpContainerAppName string

@description('Name of the Foundry account.')
param foundryAccountName string

var allMetrics = [
  {
    category: 'AllMetrics'
    enabled: true
  }
]

resource webContainerApp 'Microsoft.App/containerApps@2024-03-01' existing = {
  name: webContainerAppName
}

resource mcpContainerApp 'Microsoft.App/containerApps@2024-03-01' existing = {
  name: mcpContainerAppName
}

resource foundryAccount 'Microsoft.CognitiveServices/accounts@2026-03-01' existing = {
  name: foundryAccountName
}

resource webMetrics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'health-dashboard-metrics'
  scope: webContainerApp
  properties: {
    workspaceId: workspaceId
    metrics: allMetrics
  }
}

resource mcpMetrics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'health-dashboard-metrics'
  scope: mcpContainerApp
  properties: {
    workspaceId: workspaceId
    metrics: allMetrics
  }
}

resource foundryMetrics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'health-dashboard-metrics'
  scope: foundryAccount
  properties: {
    workspaceId: workspaceId
    metrics: allMetrics
  }
}

output diagnosticSettingCount int = 3
