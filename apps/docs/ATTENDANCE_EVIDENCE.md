# Attendance evidence setup

## Browser requirements

Camera and geolocation permissions require a secure browser context. Serve the application over HTTPS; localhost is suitable for local development. Employees must allow the relevant camera and location permissions in their browser or device settings. A denied permission can be retried from the punch dialog after the permission is restored.

The punch dialog captures a photo separately from location. If location permission fails or the reading is too inaccurate, the employee can retry location without losing the photo. A captured location can be opened in a map only when the employee chooses the map link; the application does not embed or automatically send coordinates to a map provider.

## Organization configuration

An administrator or authorized attendance manager can configure the attendance evidence policy under **Settings → Business Settings → Attendance evidence policy**:

- Require office geofencing for each punch.
- Allow administrative quick punches with an audit reason.
- Permit image upload when camera capture is unavailable.
- Set the maximum accepted GPS accuracy in metres.

Set latitude, longitude, and allowed radius together for an office under **Settings → Locations**. Values are checked again by the API. When geofencing is enabled, the API rejects a punch if no active configured office is available for the employee or if the location and its reported accuracy circle fall outside the office radius. An employee assigned to a branch is checked against that branch; employees without a branch can use any active configured office.

Administrative quick punches are disabled unless their policy is enabled. The API requires a reason and records the actor, reason, and timestamp. Manual attendance corrections continue to require an authorized role and a reason.

Image uploads are available in the punch dialog only when the organization policy allows the fallback. The API validates the image type, file size, and file contents and stores attendance evidence privately. Camera access and upload fallback remain subject to the organization policy.

## Database change

Migration 20261228180000_attendance_office_geofences adds nullable office coordinates and radius fields. The migration is additive and has not been applied by this change. Apply it only through the verified deployment migration process for the intended database.
