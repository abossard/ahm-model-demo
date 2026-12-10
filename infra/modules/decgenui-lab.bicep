targetScope = 'resourceGroup'

// Declarative generative UI workbench and A2UI Health Model Builder:
// a single-origin Container App gated by a URL access key and a deny-by-default Foundry egress policy
// shared by decgenui-agent and a2ui-builder-agent.

@description('Primary Azure region for the workbench.')
param location string

@description('Name prefix shared by the regionally scoped resources.')
param namePrefix string

@description('Tags applied to all taggable resources.')
param tags object

@description('Managed environment hosting the Container App.')
param environmentId string

@description('Container registry that the workbench identity pulls from.')
param registryName string

@description('Foundry AIServices account name.')
param foundryAccountName string

@description('Foundry project name.')
param foundryProjectName string

@description('Legacy hosted agent name for the generic generative UI tab.')
param decgenuiAgentName string = 'decgenui-agent'

@description('Dedicated hosted agent name for the A2UI Health Model Builder.')
param a2uiAgentName string = 'a2ui-builder-agent'

@description('Image published by "azd deploy decgenui-lab". Empty until the first deploy.')
param decgenuiLabImage string = ''

@description('Placeholder image used until the service is deployed for the first time.')
param placeholderImage string = 'mcr.microsoft.com/azuredocs/containerapps-helloworld:latest'

@secure()
@description('Stable HMAC key for signing HttpOnly browser owner and access cookies across replica restarts.')
param ownerCookieKey string = ''

@secure()
@description('Shared URL access key (?key=...) required when deployed publicly without Entra login.')
param accessKey string = ''

@description('Allow listing and discovering any Azure resource group that the Container App managed identity can read via ARM RBAC.')
param allowAnyAzureScope bool = true

@description('Optional Entra directory ID for user OBO sign-in (matches ENTRA_TENANT_ID of src/web).')
param entraTenantId string = ''

@description('Optional Entra app registration client ID for user OBO sign-in (matches ENTRA_CLIENT_ID of src/web).')
param entraClientId string = ''

@description('Optional Entra delegated API scope for user OBO sign-in (matches ENTRA_API_SCOPE of src/web).')
param entraApiScope string = ''

@description('Optional comma-separated allowed Entra tenant IDs for user OBO sign-in.')
param entraAllowedTenants string = ''

var appName = 'ca-${namePrefix}-decgenui'
var identityName = 'id-${namePrefix}-decgenui'
var labTags = union(tags, { workload: 'decgenui-lab' })
var effectiveOwnerKey = empty(ownerCookieKey)
  ? '${uniqueString(resourceGroup().id, namePrefix, 'owner')}${uniqueString(subscription().id, namePrefix, 'cookie')}${uniqueString(resourceGroup().id, appName)}'
  : ownerCookieKey

// Internet egress stays enabled while the policy keeps every content filter blocking.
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
  { name: 'Protected Material Code', source: 'Completion', blocking: true, enabled: true }
]

resource registry 'Microsoft.ContainerRegistry/registries@2025-11-01' existing = {
  name: registryName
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
      defaultAction: 'Allow'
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
  tags: labTags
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

// Read-only Reader on this resource group only so the BFF can list non-health-model resources for A2UI-model-builder.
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
    value: effectiveOwnerKey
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
var entraEnv = empty(entraClientId)
  ? []
  : [
      {
        name: 'ENTRA_TENANT_ID'
        value: entraTenantId
      }
      {
        name: 'ENTRA_CLIENT_ID'
        value: entraClientId
      }
      {
        name: 'ENTRA_API_SCOPE'
        value: entraApiScope
      }
      {
        name: 'ENTRA_ALLOWED_TENANTS'
        value: entraAllowedTenants
      }
    ]

resource labApp 'Microsoft.App/containerApps@2025-01-01' = {
  name: appName
  location: location
  tags: union(labTags, { 'azd-service-name': 'decgenui-lab' })
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${labIdentity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: environmentId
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
          env: concat(baseEnv, accessEnv, entraEnv)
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

output fqdn string = labApp.properties.configuration.ingress.fqdn
output containerAppName string = labApp.name
output egressPolicyId string = decgenuiAgentEgressPolicy.id
output identityPrincipalId string = labIdentity.properties.principalId
output decgenuiAgentName string = decgenuiAgentName
output a2uiAgentName string = a2uiAgentName
