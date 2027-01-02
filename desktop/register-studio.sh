#!/usr/bin/env bash
# Publisher only. Run once in Azure Cloud Shell (Bash) in the publisher's directory.
# Package the resulting public client ID with all three desktop editions.
set -euo pipefail
set -o noclobber

name='Dataverse Studio Desktop'
resource='00000007-0000-0000-c000-000000000000' # Dynamics CRM / Dataverse
output='Studio.Desktop.clientid'

fail() { printf '%s\n' "$1" >&2; exit 1; }
guid() {
    [[ "$1" =~ ^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$ &&
       "$1" != 00000000-0000-0000-0000-000000000000 ]]
}
tenant() {
    az account show --output json | jq -er 'select(.environmentName == "AzureCloud") | .tenantId'
}
preflight() {
    [[ -w . && ! -e "$output" && ! -L "$output" ]] ||
        fail "Use a writable directory without an existing $output file."
    local count
    count=$(az ad app list --filter "displayName eq '$name'" --query 'length(@)' --output tsv) ||
        fail 'Could not check existing applications. Check directory permissions.'
    [[ "$count" == 0 ]] ||
        fail "Review the existing $name registration in Entra. If approved, save its Application (client) ID alone in $output."
}

directory=$(tenant) && guid "$directory" || fail 'Sign in to the publisher’s commercial Azure directory first.'
preflight
scope=$(az ad sp show --id "$resource" --output json |
    jq -er --arg resource "$resource" '
        select(.appId == $resource) | [.oauth2PermissionScopes[]
        | select(.isEnabled == true and .value == "user_impersonation") | .id]
        | select(length == 1) | .[0]') && guid "$scope" ||
    fail 'Could not verify the Dynamics CRM delegated permission. Check Dataverse availability and directory read access.'

printf 'Publisher tenant %s\n' "$directory"
printf 'Create one multitenant desktop registration named %s for work and school accounts.\n' "$name"
printf 'Also create its enterprise application in this publisher tenant only.\n'
printf 'Redirect URI http://localhost. Requests delegated Dynamics CRM user_impersonation. Grants no consent.\n'
read -r -p 'Type CREATE to proceed or press Enter to cancel. ' answer && [[ "$answer" == CREATE ]] ||
    fail 'Cancelled.'
current=$(tenant) && [[ "$current" == "$directory" ]] || fail 'Directory changed. Start again.'
preflight

# Only POST a new application. "az ad app create" can update an existing app by name.
body=$(jq -nc --arg name "$name" --arg resource "$resource" --arg scope "$scope" '{
    displayName: $name, signInAudience: "AzureADMultipleOrgs",
    publicClient: {redirectUris: ["http://localhost"]},
    requiredResourceAccess: [{resourceAppId: $resource, resourceAccess: [{id: $scope, type: "Scope"}]}]
}')
client=$(az rest --method post --url https://graph.microsoft.com/v1.0/applications \
    --body "$body" --query appId --output tsv) && guid "$client" ||
    fail 'Could not confirm creation. Check Entra app registrations before retrying.'
printf '%s\n' "$client" > "$output" ||
    fail "Registration created. Recover its Application (client) ID from Entra and save it in $output."

# Unlike the portal, POST /applications does not create the home service principal.
# Verify the result before distributing. Never change a customer tenant or grant consent.
current=$(tenant) && [[ "$current" == "$directory" ]] ||
    fail "Application registered. Directory changed. Review the publisher enterprise application before using $output."
if ! az ad sp create --id "$client" --output none; then
    printf 'Checking whether the enterprise application already exists.\n' >&2
fi
principal=$(az ad sp show --id "$client" --query appId --output tsv) && [[ "$principal" == "$client" ]] ||
    fail "Registration saved in $output. Allow time for replication, then verify the enterprise application as described in the publisher guide. Do not register again."
printf 'Created %s. Include %s beside Studio.Engine in each desktop package.\n' "$name" "$output"
