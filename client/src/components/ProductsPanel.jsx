import React, { useState } from 'react';
import { Plus, Trash2, Package, Paintbrush, Sofa, DoorOpen, Grid3X3, Edit2, Check, X } from 'lucide-react';
import useStore from '../store/useStore';

const PRODUCT_TYPES = [
  { value: 'carpet', label: 'Carpet', icon: Grid3X3 },
  { value: 'cabinet', label: 'Cabinet', icon: Package },
  { value: 'chair', label: 'Chair/Furniture', icon: Sofa },
  { value: 'door', label: 'Door', icon: DoorOpen },
  { value: 'custom', label: 'Custom', icon: Package },
];

const DEFAULT_COLORS = [
  '#3b82f6', // Blue
  '#ef4444', // Red
  '#10b981', // Green
  '#f59e0b', // Amber
  '#8b5cf6', // Purple
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#84cc16', // Lime
  '#f97316', // Orange
  '#6366f1', // Indigo
];

const ProductsPanel = () => {
  const { products, addProduct, updateProduct, deleteProduct, setActiveProductId, activeProductId } = useStore();
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  
  // Form state for new product
  const [newProduct, setNewProduct] = useState({
    name: '',
    type: 'custom',
    color: '#3b82f6',
    height: 1.0, // meters
    width: 1.0, // meters
    depth: 0.1, // meters
  });

  const handleAddProduct = () => {
    if (!newProduct.name.trim()) {
      alert('Please enter a product name');
      return;
    }

    addProduct({
      name: newProduct.name.trim(),
      type: newProduct.type,
      color: newProduct.color,
      height: parseFloat(newProduct.height) || 1.0,
      width: parseFloat(newProduct.width) || 1.0,
      depth: parseFloat(newProduct.depth) || 0.1,
    });

    setNewProduct({
      name: '',
      type: 'custom',
      color: '#3b82f6',
      height: 1.0,
      width: 1.0,
      depth: 0.1,
    });
    setShowAddForm(false);
  };

  const handleUpdateProduct = (id, updates) => {
    updateProduct(id, updates);
  };

  const getTypeIcon = (type) => {
    const typeInfo = PRODUCT_TYPES.find(t => t.value === type);
    const IconComponent = typeInfo?.icon || Package;
    return <IconComponent className="w-4 h-4" />;
  };

  return (
    <div className="h-full flex flex-col bg-background">
      {/* Header */}
      <div className="p-3 border-b border-border sm:p-6">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-xl font-semibold">Products</h2>
          <button
            onClick={() => setShowAddForm(!showAddForm)}
            className="flex items-center gap-2 px-3 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors text-sm font-medium"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>
        <p className="text-sm text-muted-foreground">
          Create products to place on your blueprints. Products will appear as 3D objects in the model view.
        </p>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-auto">
        {/* Add Product Form */}
        {showAddForm && (
          <div className="p-4 border-b border-border bg-card">
            <h3 className="text-sm font-semibold mb-4">New Product</h3>
            
            <div className="space-y-4">
              {/* Product Name */}
              <div>
                <label className="block text-sm font-medium mb-1">Product Name</label>
                <input
                  type="text"
                  value={newProduct.name}
                  onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
                  placeholder="e.g., Office Chair, Kitchen Cabinet..."
                  className="w-full px-3 py-2 bg-background border border-input rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              {/* Product Type */}
              <div>
                <label className="block text-sm font-medium mb-1">Type</label>
                <div className="grid grid-cols-3 gap-2">
                  {PRODUCT_TYPES.map((type) => {
                    const IconComponent = type.icon;
                    return (
                      <button
                        key={type.value}
                        onClick={() => setNewProduct({ ...newProduct, type: type.value })}
                        className={`flex flex-col items-center gap-1 p-2 rounded-md border transition-colors ${
                          newProduct.type === type.value
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-input hover:border-primary/50'
                        }`}
                      >
                        <IconComponent className="w-5 h-5" />
                        <span className="text-xs">{type.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Color Picker */}
              <div>
                <label className="block text-sm font-medium mb-1">Color (for 3D)</label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {DEFAULT_COLORS.map((color) => (
                    <button
                      key={color}
                      onClick={() => setNewProduct({ ...newProduct, color })}
                      className={`w-8 h-8 rounded-md transition-transform ${
                        newProduct.color === color ? 'ring-2 ring-primary ring-offset-2 scale-110' : ''
                      }`}
                      style={{ backgroundColor: color }}
                      title={color}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={newProduct.color}
                    onChange={(e) => setNewProduct({ ...newProduct, color: e.target.value })}
                    className="w-10 h-8 rounded cursor-pointer"
                  />
                  <input
                    type="text"
                    value={newProduct.color}
                    onChange={(e) => setNewProduct({ ...newProduct, color: e.target.value })}
                    className="flex-1 px-3 py-1 bg-background border border-input rounded-md text-sm font-mono"
                  />
                </div>
              </div>

              {/* Width */}
              <div>
                <label className="block text-sm font-medium mb-1">Width (meters)</label>
                <input
                  type="number"
                  value={newProduct.width}
                  onChange={(e) => setNewProduct({ ...newProduct, width: e.target.value })}
                  min="0.1"
                  max="10"
                  step="0.1"
                  className="w-full px-3 py-2 bg-background border border-input rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  This determines the width of the 3D box representation
                </p>
              </div>

              {/* Height */}
              <div>
                <label className="block text-sm font-medium mb-1">Height (meters)</label>
                <input
                  type="number"
                  value={newProduct.height}
                  onChange={(e) => setNewProduct({ ...newProduct, height: e.target.value })}
                  min="0.1"
                  max="10"
                  step="0.1"
                  className="w-full px-3 py-2 bg-background border border-input rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  This determines the height of the 3D box representation
                </p>
              </div>

              {/* Depth */}
              <div>
                <label className="block text-sm font-medium mb-1">Depth (meters)</label>
                <input
                  type="number"
                  value={newProduct.depth}
                  onChange={(e) => setNewProduct({ ...newProduct, depth: e.target.value })}
                  min="0.01"
                  max="2"
                  step="0.01"
                  className="w-full px-3 py-2 bg-background border border-input rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  This determines the depth/thickness of the 3D box representation
                </p>
              </div>

              {/* Actions */}
              <div className="flex gap-2">
                <button
                  onClick={handleAddProduct}
                  className="flex-1 px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors text-sm font-medium"
                >
                  Add Product
                </button>
                <button
                  onClick={() => {
                    setShowAddForm(false);
                    setNewProduct({
                      name: '',
                      type: 'custom',
                      color: '#3b82f6',
                      height: 1.0,
                      width: 1.0,
                      depth: 0.1,
                    });
                  }}
                  className="px-4 py-2 bg-secondary text-secondary-foreground rounded-md hover:bg-secondary/80 transition-colors text-sm font-medium"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Products List */}
        <div className="p-4">
          {products.length === 0 ? (
            <div className="text-center py-12">
              <Package className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <h3 className="text-lg font-medium mb-2">No products yet</h3>
              <p className="text-sm text-muted-foreground mb-4">
                Add products like carpets, cabinets, chairs, or doors to place on your blueprints.
              </p>
              <button
                onClick={() => setShowAddForm(true)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors text-sm font-medium"
              >
                <Plus className="w-4 h-4" />
                Add Your First Product
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {products.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  isActive={activeProductId === product.id}
                  isEditing={editingId === product.id}
                  onSelect={() => setActiveProductId(product.id === activeProductId ? null : product.id)}
                  onEdit={() => setEditingId(product.id)}
                  onSave={() => setEditingId(null)}
                  onCancel={() => setEditingId(null)}
                  onUpdate={(updates) => handleUpdateProduct(product.id, updates)}
                  onDelete={() => {
                    if (confirm(`Delete "${product.name}"?`)) {
                      deleteProduct(product.id);
                      if (activeProductId === product.id) {
                        setActiveProductId(null);
                      }
                    }
                  }}
                  getTypeIcon={getTypeIcon}
                />
              ))}
            </div>
          )}
        </div>

        {/* Footer Info */}
        <div className="p-4 border-t border-border bg-card">
          <div className="flex items-start gap-3 text-sm">
            <Paintbrush className="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-medium mb-1">Using Products & Paint Tool</p>
              <ol className="text-muted-foreground text-xs space-y-1 list-decimal list-inside">
                <li>Create products here with name, color, width, height, and depth</li>
                <li>Go to the Measure tab and select "Product" tool</li>
                <li>Click on the blueprint to place the product with predefined dimensions</li>
                <li>Configure the placed item in the right panel</li>
                <li>Generate 3D to see products as boxes</li>
              </ol>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// Product Card Component
const ProductCard = ({ 
  product, 
  isActive, 
  isEditing, 
  onSelect, 
  onEdit, 
  onSave, 
  onCancel, 
  onUpdate, 
  onDelete,
  getTypeIcon 
}) => {
  const [editValues, setEditValues] = useState({
    name: product.name,
    color: product.color,
    height: product.height,
    width: product.width,
    depth: product.depth,
  });

  const handleSave = () => {
    onUpdate(editValues);
    onSave();
  };

  if (isEditing) {
    return (
      <div className="p-4 bg-card border-2 border-primary rounded-lg">
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1">Name</label>
            <input
              type="text"
              value={editValues.name}
              onChange={(e) => setEditValues({ ...editValues, name: e.target.value })}
              className="w-full px-2 py-1 bg-background border border-input rounded text-sm"
            />
          </div>
          <div className="flex gap-2">
            <div className="flex-1">
              <label className="block text-xs font-medium mb-1">Color</label>
              <div className="flex gap-2">
                <input
                  type="color"
                  value={editValues.color}
                  onChange={(e) => setEditValues({ ...editValues, color: e.target.value })}
                  className="w-8 h-8 rounded cursor-pointer"
                />
                <input
                  type="text"
                  value={editValues.color}
                  onChange={(e) => setEditValues({ ...editValues, color: e.target.value })}
                  className="flex-1 px-2 py-1 bg-background border border-input rounded text-xs font-mono"
                />
              </div>
            </div>
            <div className="w-20">
              <label className="block text-xs font-medium mb-1">Width (m)</label>
              <input
                type="number"
                value={editValues.width}
                onChange={(e) => setEditValues({ ...editValues, width: e.target.value })}
                min="0.1"
                max="10"
                step="0.1"
                className="w-full px-2 py-1 bg-background border border-input rounded text-sm"
              />
            </div>
            <div className="w-20">
              <label className="block text-xs font-medium mb-1">Height (m)</label>
              <input
                type="number"
                value={editValues.height}
                onChange={(e) => setEditValues({ ...editValues, height: e.target.value })}
                min="0.1"
                max="10"
                step="0.1"
                className="w-full px-2 py-1 bg-background border border-input rounded text-sm"
              />
            </div>
            <div className="w-20">
              <label className="block text-xs font-medium mb-1">Depth (m)</label>
              <input
                type="number"
                value={editValues.depth}
                onChange={(e) => setEditValues({ ...editValues, depth: e.target.value })}
                min="0.01"
                max="2"
                step="0.01"
                className="w-full px-2 py-1 bg-background border border-input rounded text-sm"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleSave}
              className="flex-1 flex items-center justify-center gap-1 px-3 py-1 bg-primary text-primary-foreground rounded text-sm"
            >
              <Check className="w-3 h-3" />
              Save
            </button>
            <button
              onClick={onCancel}
              className="flex-1 flex items-center justify-center gap-1 px-3 py-1 bg-secondary text-secondary-foreground rounded text-sm"
            >
              <X className="w-3 h-3" />
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`p-4 bg-card border rounded-lg transition-all cursor-pointer ${
        isActive 
          ? 'border-primary ring-2 ring-primary/20' 
          : 'border-border hover:border-primary/50'
      }`}
      onClick={onSelect}
    >
      <div className="flex items-start gap-3">
        {/* Color Indicator */}
        <div
          className="w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0"
          style={{ backgroundColor: product.color }}
        >
          <span className="text-white drop-shadow">
            {getTypeIcon(product.type)}
          </span>
        </div>

        {/* Details */}
        <div className="flex-1 min-w-0">
          <h4 className="font-medium truncate">{product.name}</h4>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mt-1">
            <span className="capitalize">{product.type}</span>
            <span>•</span>
            <span>{product.width}m × {product.height}m</span>
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={onEdit}
            className="p-1.5 hover:bg-accent rounded transition-colors"
            title="Edit product"
          >
            <Edit2 className="w-4 h-4" />
          </button>
          <button
            onClick={onDelete}
            className="p-1.5 hover:bg-destructive/10 hover:text-destructive rounded transition-colors"
            title="Delete product"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Active Indicator */}
      {isActive && (
        <div className="mt-3 pt-3 border-t border-border">
          <p className="text-xs text-primary font-medium">
            ✓ Selected — Go to Measure tab and use Product tool to place this item
          </p>
        </div>
      )}
    </div>
  );
};

export default ProductsPanel;
