# Proposed Database Schema

## companies

* id
* name
* createdAt
* updatedAt

## users

* id
* companyId
* firstName
* lastName
* email
* passwordHash
* role
* createdAt
* updatedAt

## projects

* id
* companyId
* name
* description
* createdAt
* updatedAt

## documents

* id
* projectId
* fileName
* filePath
* calibrationData
* createdAt

## rooms

* id
* projectId
* name
* area
* wallArea

## measurements

* id
* roomId
* measurementType
* value
* unit

## assets

* id
* projectId
* assetName
* category
* installDate
* expectedLife
* remainingLife
* notes

## reports

* id
* projectId
* reportType
* generatedAt

