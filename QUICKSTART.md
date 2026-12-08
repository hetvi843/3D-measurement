# Quick Start Guide

## Prerequisites

- Node.js 18+ installed
- npm or yarn package manager

## Installation

```bash
# Install all dependencies
npm run install:all
```

## Running the Application

### Option 1: Run Both Client and Server Together

```bash
npm run dev
```

This will start:
- **Frontend (Client)**: http://localhost:5173
- **Backend (Server)**: http://localhost:3001

### Option 2: Run Separately

In one terminal:
```bash
cd client
npm run dev
```

In another terminal:
```bash
cd server
npm run dev
```

### Option 3: Using Docker

```bash
# Build and start containers
docker-compose up

# Or run in background
docker-compose up -d

# Stop containers
docker-compose down
```

## Usage

1. **Open the app** at http://localhost:5173
2. **Upload PDF blueprints** (drag & drop or click to browse)
3. **Categorize pages** as floor plans, elevations, or ceiling plans
4. **Create room cards** by pairing floor plans with elevation views
5. **Calibrate scale**:
   - Click the Ruler tool
   - Draw a line on a known dimension
   - Enter the real-world measurement in millimeters
6. **Measure areas**:
   - Use Rectangle tool for simple rectangular areas
   - Use Polygon tool for complex shapes
   - Click points to draw, click near the first point to close
7. **Configure tiles**:
   - Set tile dimensions (mm)
   - Choose layout pattern
   - Adjust waste percentage
8. **Export results**:
   - Go to Export tab
   - Download as CSV or JSON

## API Endpoints

The backend server provides these endpoints:

- `GET /api/health` - Health check
- `POST /api/analyze-scale` - Analyze blueprint for scale detection (uses OpenAI)
- `POST /api/measurement-help` - Get AI assistance for measurements
- `POST /api/detect-features` - Detect rooms and features in blueprint

## Environment Variables

Make sure your `.env` file contains:

```
OPENAI_API_KEY=your_api_key_here
```

## Features

### PDF Management
- Upload multiple PDF files
- Automatic page extraction and thumbnail generation
- Categorize pages (floor, elevation, ceiling, other)

### Room Management
- Create room cards
- Pair floor plans with elevation views
- Track measurements per room

### Measurement Tools
- **Select Tool**: Move canvas, select shapes
- **Calibration Tool**: Set scale from known dimensions
- **Rectangle Tool**: Draw rectangular areas
- **Polygon Tool**: Draw custom polygons
- **Exclusion Tool**: Subtract areas (e.g., for cutouts)
- **Undo/Redo**: Full history support
- **Zoom**: Zoom in/out for precision

### Calculations
- Automatic area calculation in m²
- Tile requirements calculation
- Waste percentage
- Layout adjustments (stacked, diagonal, herringbone)
- Boxes needed calculation

### Export Options
- CSV format for spreadsheets
- JSON format for full project data
- Summary table with all measurements

## Troubleshooting

### Port already in use

If ports 3001 or 5173 are in use:

Client: Edit `client/vite.config.js` and change the port
Server: Edit `server/server.js` or set PORT environment variable

### PDF not loading

- Ensure PDF files are valid
- Check browser console for errors
- Try with a different PDF

### OpenAI API errors

- Verify your API key in `.env`
- Check API quota/credits
- Ensure internet connection

### Canvas rendering issues

- Try refreshing the page
- Clear browser cache
- Ensure browser supports HTML5 Canvas

## Development

### Project Structure

```
Blueprint Prototype/
├── client/               # React frontend
│   ├── src/
│   │   ├── components/  # React components
│   │   ├── services/    # API and PDF services
│   │   ├── store/       # Zustand state management
│   │   └── utils/       # Helper functions
│   └── package.json
├── server/              # Node.js backend
│   ├── server.js        # Express server with OpenAI
│   └── package.json
├── docker-compose.yml   # Docker configuration
└── README.md
```

### Tech Stack

**Frontend:**
- React 18
- Konva / React-Konva (Canvas rendering)
- Tailwind CSS (Styling)
- Radix UI (Components)
- Zustand (State management)
- PDF.js (PDF processing)
- Axios (HTTP client)

**Backend:**
- Node.js
- Express
- OpenAI API
- CORS

## Next Steps

- Test with your blueprint PDFs
- Calibrate scales accurately
- Measure rooms and export calculations
- Review the LARAVEL_INTEGRATION.md file for Laravel integration

## Support

For issues or questions, refer to the README.md and LARAVEL_INTEGRATION.md files.
