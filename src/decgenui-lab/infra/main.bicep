targetScope = 'resourceGroup'

@minLength(1)
@maxLength(20)
@description('Name of the existing azd environment that owns the ACR, Container Apps environment, and Foundry project.')
param environmentName string

@minLength(1)
@description('Azure region of the existing resource group.')
param location string = resourceGroup().location

@minLength(5)
@description('Existing Azure Container Registry name.')
param registryName string

@minLength(1)
@description('Existing Azure Container Apps managed environment name.')
param containerAppsEnvironmentName string = 'cae-${environmentName}'

@minLength(2)
@description('Existing Foundry AIServices account name.')
param foundryAccountName string

@minLength(2)
@description('Existing Foundry project name.')
param foundryProjectName string = 'proj-${environmentName}'

@description('Model deployment name inside the Foundry account.')
param modelDeploymentName string = 'gpt-54-mini'

@description('Hosted agent name for decgenui-lab.')
param decgenuiAgentName string = 'decgenui-agent'

@description('Hosted agent name for the A2UI Health Model Builder.')
param a2uiAgentName string = 'a2ui-builder-agent'

@description('Image for the decgenui-lab Container App, published by azd deploy decgenui-lab.')
param decgenuiLabImage string = ''

@secure()
@minLength(32)
@description('Stable HMAC key for signing HttpOnly browser owner cookies across replica restarts.')
param ownerCookieKey string

@secure()
@description('Shared URL access key (?key=...) gating decgenui-lab without Entra sign-in.')
param accessKey string = ''

@description('Allow listing and discovering any Azure resource group that the Container App managed identity can read via ARM RBAC.')
param allowAnyAzureScope bool = true

var placeholderImage = 'mcr.microsoft.com/azuredocs/containerapps-helloworld:latest'
var appName = 'ca-${environmentName}-decgenui'
var identityName = 'id-${environmentName}-decgenui'
var tags = {
  'azd-env-name': environmentName
  workload: 'decgenui-lab'
}

// Strict egress allow-list: only the Foundry account hosts that hold the model deployment and durable state store.
var egressAllowedHosts = [
  '${foundryAccountName}.services.ai.azure.com'
  '${foundryAccountName}.openai.azure.com'
  '${foundryAccountName}.cognitiveservices.azure.com'
]

var contentFilters = [
  { name: 'Hate', source: 'Prompt', severityThreshold: 'Medium', blocking: true, enabled: true }
  { name: 'Hate', source: 'Completion', severityThreshold: 'Medium', blocking: true, enabled: true }
  { name: 'Sexual', source: 'Prompt', severityThreshold: 'Medium', blocking: true, enabled: true }
  { name: 'Sexual', source: 'Completion', severityThreshold: 'Medium', blocking: true, enabled: true }
  { name: 'Violence', source: 'Prompt', severityThreshold: 'Medium', blocking: true, enabled: true }
  { name: 'Violence', source: 'Completion', severityThreshold: 'Medium', blocking: true, enabled: true }
  { name: 'Selfharm', source: 'Prompt', severityThreshold: 'Medium', blocking: true, enabled: true }
  { name: 'Selfharm', source: 'Completion', severityThreshold: 'Medium', blocking: true, enabled: true }
  { name: 'Jailbreak', source: 'Prompt', blocking: true, enabled: true }
  { name: 'Protected Material Text', source: 'Completion', blocking: true, enabled: true }
  { name: 'Protected Material Code', source: 'Completion', blocking: false, enabled: true }
]

resource registry 'Microsoft.ContainerRegistry/registries@2025-11-01' existing = {
  name: registryName
}

resource containerEnv 'Microsoft.App/managedEnvironments@2025-01-01' existing = {
  name: containerAppsEnvironmentName
}

resource foundryAccount 'Microsoft.CognitiveServices/accounts@2026-03-01' existing = {
  name: foundryAccountName
}

resource foundryProject 'Microsoft.CognitiveServices/accounts/projects@2026-03-01' existing = {
  parent: foundryAccount
  name: foundryProjectName
}

resource decgenuiAgentEgressPolicy 'Microsoft.CognitiveServices/accounts/raiPolicies@2026-05-15-preview' = {
  parent: foundryAccount
  name: 'decgenui-agent-egress'
  properties: {
    mode: 'Blocking'
    basePolicyName: 'Microsoft.DefaultV2'
    contentFilters: contentFilters
    egressPolicy: {
      mode: 'Enforced'
      defaultAction: 'Deny'
      rules: [
        for (host, index) in egressAllowedHosts: {
          name: 'allow-${index}'
          ruleType: 'Fqdn'
          match: {
            host: host
          }
          action: {
            actionType: 'Allow'
          }
        }
      ]
    }
  }
}

resource labIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: identityName
  location: location
  tags: tags
}

resource labAcrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, labIdentity.id, 'AcrPull')
  properties: {
    principalId: labIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      '7f951dda-4ed3-4680-a7ca-43fe172d538d'
    )
  }
}

resource labAgentConsumer 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: foundryProject
  name: guid(foundryProject.id, labIdentity.id, 'Foundry Agent Consumer')
  properties: {
    principalId: labIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      'eed3b665-ab3a-47b6-8f48-c9382fb1dad6'
    )
  }
}

resource labRgReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, labIdentity.id, 'Reader')
  properties: {
    principalId: labIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      'acdd72a7-3385-48ef-bd42-f606fba81ae7'
    )
  }
}

var projectEndpoint = 'https://${foundryAccount.name}.services.ai.azure.com/api/projects/${foundryProject.name}'
var baseSecrets = [
  {
    name: 'decgenui-owner-key'
    value: ownerCookieKey
  }
]
var accessSecret = empty(accessKey)
  ? []
  : [
      {
        name: 'decgenui-access-key'
        value: accessKey
      }
    ]
var baseEnv = [
  {
    name: 'AZURE_CLIENT_ID'
    value: labIdentity.properties.clientId
  }
  {
    name: 'AZURE_TOKEN_CREDENTIALS'
    value: 'ManagedIdentityCredential'
  }
  {
    name: 'DECGENUI_REQUIRE_HTTPS_COOKIES'
    value: 'true'
  }
  {
    name: 'DECGENUI_OWNER_KEY'
    secretRef: 'decgenui-owner-key'
  }
  {
    name: 'Agent__Mode'
    value: 'Foundry'
  }
  {
    name: 'FOUNDRY_PROJECT_ENDPOINT'
    value: projectEndpoint
  }
  {
    name: 'FOUNDRY_DECGENUI_AGENT_NAME'
    value: decgenuiAgentName
  }
  {
    name: 'A2UI_AGENT_NAME'
    value: a2uiAgentName
  }
  {
    name: 'AZURE_SUBSCRIPTION_ID'
    value: subscription().subscriptionId
  }
  {
    name: 'AZURE_RESOURCE_GROUP'
    value: resourceGroup().name
  }
  {
    name: 'A2uiBuilder__AllowAnyScope'
    value: string(allowAnyAzureScope)
  }
]
var accessEnv = empty(accessKey)
  ? []
  : [
      {
        name: 'DECGENUI_ACCESS_KEY'
        secretRef: 'decgenui-access-key'
      }
    ]

resource labApp 'Microsoft.App/containerApps@2025-01-01' = {
  name: appName
  location: location
  tags: union(tags, { 'azd-service-name': 'decgenui-lab' })
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${labIdentity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: containerEnv.id
    configuration: {
      activeRevisionsMode: 'Single'
      secrets: concat(baseSecrets, accessSecret)
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: labIdentity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'decgenui-lab'
          image: empty(decgenuiLabImage) ? placeholderImage : decgenuiLabImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: concat(baseEnv, accessEnv)
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 1
      }
    }
  }
  dependsOn: [
    labAcrPull
    labAgentConsumer
    labRgReader
  ]
}

output AZURE_SUBSCRIPTION_ID string = subscription().subscriptionId
output AZURE_RESOURCE_GROUP string = resourceGroup().name
output AZURE_CONTAINER_REGISTRY_NAME string = registry.name
output AZURE_CONTAINER_REGISTRY_ENDPOINT string = registry.properties.loginServer
output AZURE_AI_PROJECT_ID string = foundryProject.id
output AZURE_AI_PROJECT_ENDPOINT string = projectEndpoint
output FOUNDRY_PROJECT_ENDPOINT string = projectEndpoint
output FOUNDRY_MODEL_DEPLOYMENT_NAME string = modelDeploymentName
output DECGENUI_AGENT_NAME string = decgenuiAgentName
output A2UI_AGENT_NAME string = a2uiAgentName
output DECGENUI_AGENT_EGRESS_POLICY_ID string = decgenuiAgentEgressPolicy.id
output DECGENUI_LAB_URL string = 'https://${labApp.properties.configuration.ingress.fqdn}/'
output DECGENUI_LAB_IDENTITY_PRINCIPAL_ID string = labIdentity.properties.principalId
