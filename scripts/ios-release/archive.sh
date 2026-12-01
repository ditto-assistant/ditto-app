#!/bin/bash
set -euo pipefail
: "${RUNNER_TEMP:?}" "${DITTO_APP_VERSION:?}"
app_uuid=$(/usr/libexec/PlistBuddy -c 'Print :UUID' "$RUNNER_TEMP/app.plist")
ext_uuid=$(/usr/libexec/PlistBuddy -c 'Print :UUID' "$RUNNER_TEMP/extension.plist")
share_uuid=$(/usr/libexec/PlistBuddy -c 'Print :UUID' "$RUNNER_TEMP/share-extension.plist")
archive="$RUNNER_TEMP/ditto.xcarchive"
export_dir="$RUNNER_TEMP/ios-export"
/usr/libexec/PlistBuddy -c 'Clear dict' "$RUNNER_TEMP/export.plist"
/usr/libexec/PlistBuddy -c 'Add :method string app-store-connect' "$RUNNER_TEMP/export.plist"
/usr/libexec/PlistBuddy -c 'Add :destination string export' "$RUNNER_TEMP/export.plist"
/usr/libexec/PlistBuddy -c 'Add :signingStyle string manual' "$RUNNER_TEMP/export.plist"
/usr/libexec/PlistBuddy -c 'Add :teamID string HS4W876DT9' "$RUNNER_TEMP/export.plist"
/usr/libexec/PlistBuddy -c 'Add :provisioningProfiles dict' "$RUNNER_TEMP/export.plist"
/usr/libexec/PlistBuddy -c "Add :provisioningProfiles:ai.heyditto.assistant string $app_uuid" "$RUNNER_TEMP/export.plist"
/usr/libexec/PlistBuddy -c "Add :provisioningProfiles:ai.heyditto.assistant.DittoLiveActivities string $ext_uuid" "$RUNNER_TEMP/export.plist"
/usr/libexec/PlistBuddy -c "Add :provisioningProfiles:ai.heyditto.assistant.DittoShare string $share_uuid" "$RUNNER_TEMP/export.plist"
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -destination 'generic/platform=iOS' -archivePath "$archive" DITTO_SIGN_STYLE=Manual DITTO_SIGN_IDENTITY="Apple Distribution" DITTO_APP_PROFILE="$app_uuid" DITTO_EXTENSION_PROFILE="$ext_uuid" DITTO_SHARE_EXTENSION_PROFILE="$share_uuid" archive
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$export_dir" -exportOptionsPlist "$RUNNER_TEMP/export.plist"
