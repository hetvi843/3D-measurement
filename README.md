# Blueprint Measurement Calculation Module

A browser-based interior design assisted measurement tool that helps engineers and designers calculate material requirements from blueprint PDFs.

## Features

- **PDF Upload & Management**: Upload blueprints and categorize pages (floor plans, elevations, etc.)
- **Scale Calibration**: Manual or AI-assisted scale detection
- **Interactive Measurement**: Draw polygons, rectangles, and exclusions on floor plans and elevations
- **Room Pairing**: Link floor plans with corresponding elevation views
- **Tile Calculations**: Calculate tiles needed with waste percentage and layout options
- **Export Options**: CSV, Google Sheets, and PDF reports

## Tech Stack

- **Frontend**: React, Konva (canvas), Tailwind CSS, Radix UI
- **Backend**: Node.js, Express
- **AI**: OpenAI Vision API
- **PDF Processing**: PDF.js

## Installation

1. Install all dependencies:
```bash
npm run install:all
```

2. Make sure your `.env` file contains your OpenAI API key:
```
OPENAI_API_KEY=your_key_here
```

3. Run the development server:
```bash
npm run dev
```

This will start:
- Client on http://localhost:5173
- Server on http://localhost:3001

## Usage

1. **Create Project**: Upload PDF blueprints
2. **Select Pages**: Pair floor plans with elevation views to create room cards
3. **Calibrate Scale**: Draw a calibration line and enter real-world measurement
4. **Measure Floor**: Use polygon tools to outline floor areas
5. **Measure Walls**: Outline tiled wall areas on elevation views
6. **Configure Tiles**: Set tile dimensions, layout, and waste percentage
7. **Review & Export**: View summary and export calculations

## Laravel Integration

This module is built as a standalone prototype but ready to integrate with Laravel:

- All state is managed client-side (localStorage/sessionStorage)
- API endpoints are RESTful and can be integrated with Laravel routes
- Frontend can be built and served from Laravel's `public` directory
- Backend logic can be ported to Laravel controllers

## Docker Support

A Docker configuration is included for easy deployment.

## License

MIT
