# Blueprint Measurement Tool - Laravel Integration Guide

## Overview

This prototype is built as a standalone React + Node.js application but is designed to be integrated into a Laravel application.

## Integration Steps

### 1. Frontend Integration

#### Option A: Build and Serve from Laravel Public Directory

```bash
# Build the React app
cd client
npm run build

# Copy built files to Laravel public directory
cp -r dist/* /path/to/laravel/public/blueprint-tool/
```

In your Laravel blade template:
```php
<!-- resources/views/blueprint-tool.blade.php -->
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Blueprint Measurement Tool</title>
    <script type="module" src="{{ asset('blueprint-tool/assets/index.js') }}"></script>
    <link rel="stylesheet" href="{{ asset('blueprint-tool/assets/index.css') }}">
</head>
<body>
    <div id="root"></div>
</body>
</html>
```

#### Option B: Laravel Mix/Vite Integration

1. Move React source files to `resources/js/blueprint-tool/`
2. Configure Laravel Vite to build the React app
3. Use Laravel's asset bundling

### 2. Backend Integration

#### Option A: Port API to Laravel Controllers

Create a new controller:
```php
<?php
// app/Http/Controllers/BlueprintAPIController.php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use OpenAI\Laravel\Facades\OpenAI;

class BlueprintAPIController extends Controller
{
    public function analyzeScale(Request $request)
    {
        $image = $request->input('image');
        
        $response = OpenAI::chat()->create([
            'model' => 'gpt-4o',
            'messages' => [
                [
                    'role' => 'user',
                    'content' => [
                        [
                            'type' => 'text',
                            'text' => 'Analyze this architectural blueprint...'
                        ],
                        [
                            'type' => 'image_url',
                            'image_url' => ['url' => $image]
                        ]
                    ]
                ]
            ]
        ]);
        
        return response()->json([
            'success' => true,
            'analysis' => json_decode($response->choices[0]->message->content)
        ]);
    }
    
    // Add other endpoints: measurementHelp, detectFeatures
}
```

Add routes in `routes/api.php`:
```php
Route::prefix('blueprint')->group(function () {
    Route::post('/analyze-scale', [BlueprintAPIController::class, 'analyzeScale']);
    Route::post('/measurement-help', [BlueprintAPIController::class, 'measurementHelp']);
    Route::post('/detect-features', [BlueprintAPIController::class, 'detectFeatures']);
});
```

#### Option B: Keep Node.js Backend (Proxy Approach)

Keep the Node.js server running and proxy requests from Laravel:

```php
// In your Laravel route or controller
use Illuminate\Support\Facades\Http;

$response = Http::post('http://localhost:3001/api/analyze-scale', [
    'image' => $imageData
]);

return $response->json();
```

### 3. Database Integration (Optional)

If you want to persist projects to database instead of localStorage:

#### Create Migration

```bash
php artisan make:migration create_blueprint_projects_table
```

```php
<?php
// database/migrations/xxxx_create_blueprint_projects_table.php

public function up()
{
    Schema::create('blueprint_projects', function (Blueprint $table) {
        $table->id();
        $table->string('name');
        $table->json('pdf_pages')->nullable();
        $table->json('rooms')->nullable();
        $table->json('settings')->nullable();
        $table->foreignId('user_id')->nullable()->constrained();
        $table->timestamps();
    });
}
```

#### Create Model

```bash
php artisan make:model BlueprintProject
```

```php
<?php
// app/Models/BlueprintProject.php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class BlueprintProject extends Model
{
    protected $fillable = ['name', 'pdf_pages', 'rooms', 'settings', 'user_id'];
    
    protected $casts = [
        'pdf_pages' => 'array',
        'rooms' => 'array',
        'settings' => 'array',
    ];
    
    public function user()
    {
        return $this->belongsTo(User::class);
    }
}
```

#### Update Frontend API Service

Modify `client/src/services/api.js` to include project CRUD operations:

```javascript
export const api = {
  // ... existing methods
  
  async saveProject(projectData) {
    const response = await axios.post('/api/blueprint/projects', projectData);
    return response.data;
  },
  
  async loadProject(projectId) {
    const response = await axios.get(`/api/blueprint/projects/${projectId}`);
    return response.data;
  },
  
  async listProjects() {
    const response = await axios.get('/api/blueprint/projects');
    return response.data;
  },
};
```

### 4. Authentication Integration

If using Laravel authentication:

```javascript
// In your Vite config or axios setup
import axios from 'axios';

// Get CSRF token from Laravel
axios.defaults.headers.common['X-CSRF-TOKEN'] = document.querySelector('meta[name="csrf-token"]').getAttribute('content');

// Include Laravel session
axios.defaults.withCredentials = true;
```

### 5. File Upload Integration

Use Laravel's file storage for PDFs:

```php
// Upload endpoint
public function uploadPDF(Request $request)
{
    $request->validate([
        'pdf' => 'required|mimes:pdf|max:10240'
    ]);
    
    $path = $request->file('pdf')->store('blueprints', 'public');
    
    return response()->json([
        'path' => Storage::url($path),
        'filename' => $request->file('pdf')->getClientOriginalName()
    ]);
}
```

## Environment Configuration

Add to Laravel `.env`:
```
OPENAI_API_KEY=your_openai_key_here
BLUEPRINT_TOOL_URL=http://localhost:3001
```

## Composer Packages Required

```bash
composer require openai-php/laravel
```

## NPM Package Installation

```bash
# Install OpenAI PHP client
composer require openai-php/client

# If using Laravel Vite for React
npm install --save-dev @vitejs/plugin-react
```

## Production Deployment

1. Build React app: `npm run build`
2. Deploy Laravel app with built assets
3. Set up queue workers for background tasks (if needed)
4. Configure proper CORS settings
5. Set up CDN for static assets

## API Endpoints Summary

After integration, your Laravel app will have:

- `POST /api/blueprint/analyze-scale` - Analyze blueprint scale
- `POST /api/blueprint/measurement-help` - Get AI measurement assistance
- `POST /api/blueprint/detect-features` - Detect features in blueprint
- `POST /api/blueprint/projects` - Save project
- `GET /api/blueprint/projects` - List projects
- `GET /api/blueprint/projects/{id}` - Load project
- `PUT /api/blueprint/projects/{id}` - Update project
- `DELETE /api/blueprint/projects/{id}` - Delete project

## Notes

- The prototype currently uses localStorage for state persistence
- All measurements are client-side calculations
- OpenAI API calls are made server-side for security
- PDF processing happens in the browser using PDF.js
- Canvas rendering uses Konva.js which is framework-agnostic
