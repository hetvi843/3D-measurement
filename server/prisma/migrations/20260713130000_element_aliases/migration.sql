-- ASC 3D Takeoff — Building element ALIASES + the element types a strata assessment actually needs.
--
-- Purely ADDITIVE. One new column (defaulted, so every existing row is valid immediately) and a
-- handful of new GLOBAL element types. No existing row is modified except to gain aliases, and no
-- code, name, colour or category of an existing type is changed — so every measurement and asset
-- already classified against them keeps its classification exactly.
--
-- WHY ALIASES
-- A blueprint says "EL"; the legend expands it to "Elevator"; the platform's ontology calls it
-- "Lift". All three are the same building element. Without a place to record that, the only ways
-- to bridge it are (a) hardcode a synonym list in the classifier — which is precisely the
-- "hardcoded blueprint rules" this platform must not have — or (b) make every company hand-map
-- every drawing's vocabulary. Aliases make it DATA: configurable, per-tenant extendable, read by
-- the deterministic classifier, and visible in Asset Configuration alongside the rest of the
-- ontology.

-- ========================= 1. The aliases column ============================
ALTER TABLE "building_element_types"
  ADD COLUMN "aliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- ============ 2. Element types a building assessment needs ==================
-- Seeded GLOBAL (companyId NULL) so every tenant gets them; a tenant may add its own.
-- Guarded by NOT EXISTS so re-running, or a tenant that already defined the code, is safe.
INSERT INTO "building_element_types"
  ("companyId","name","code","color","parentClassification","buildingCategoryId","displayOrder","aliases","updatedAt")
SELECT NULL, v.name, v.code, v.color, v.pc,
       (SELECT id FROM "building_categories" WHERE "companyId" IS NULL AND lower(name) = lower(v.pc)),
       v.ord, v.aliases, CURRENT_TIMESTAMP
  FROM (VALUES
    -- The strata unit of ownership. "SL" on a strata plan is a Strata Lot; it is NOT the same
    -- concept as a generic Apartment, and reserve-fund apportionment depends on the distinction.
    ('Strata Lot','strata-lot','#6366f1','Space',40, ARRAY['strata lot','sl','lot','unit','strata unit']),
    ('Amenity','amenity','#14b8a6','Space',41, ARRAY['amenity','amenities','am','amenity area','common facilities','recreation']),
    ('Electrical Room','electrical-room','#f59e0b','Services',42, ARRAY['electrical','elec','electrical room','switch room','switchboard','electrical cupboard','meter room']),
    ('Corridor','corridor','#f97316','Space',43, ARRAY['corridor','corr','passage','circulation','walkway']),
    ('Lift Shaft','lift-shaft','#8b5cf6','Structure',44, ARRAY['lift shaft','elevator shaft','liftwell','hoistway','shaft'])
  ) AS v(name,code,color,pc,ord,aliases)
 WHERE NOT EXISTS (
   SELECT 1 FROM "building_element_types" WHERE "companyId" IS NULL AND code = v.code
 );

-- ============ 3. Aliases for the element types already seeded ===============
-- Only fills EMPTY alias arrays, so a company that has already curated its own is never
-- overwritten. Names/codes/colours are untouched.
UPDATE "building_element_types" bet
   SET "aliases" = v.aliases
  FROM (VALUES
    ('lift',          ARRAY['lift','elevator','el','elev','lift car']),
    ('staircase',     ARRAY['staircase','stair','stairs','stairwell','stairway','st','fire stair','egress stair']),
    ('hallway',       ARRAY['hallway','hall','corridor','passage','circulation']),
    ('parking',       ARRAY['parking','p','car park','carpark','parking bay','parking space','garage']),
    ('balcony',       ARRAY['balcony','b','balconies','terrace','deck','patio']),
    ('plant-room',    ARRAY['plant room','plant','mechanical room','mech room','plantroom','mechanical']),
    ('common-area',   ARRAY['common area','common','shared area','common property','cp']),
    ('lift-lobby',    ARRAY['lift lobby','elevator lobby','lobby']),
    ('storage',       ARRAY['storage','store','storeroom','store room','locker']),
    ('apartment',     ARRAY['apartment','apt','flat','residence','dwelling']),
    ('garden',        ARRAY['garden','landscape','lawn','courtyard']),
    ('roof',          ARRAY['roof','roof deck','rooftop']),
    ('exterior-wall', ARRAY['exterior wall','external wall','façade','facade']),
    ('interior-wall', ARRAY['interior wall','internal wall','partition'])
  ) AS v(code, aliases)
 WHERE bet."companyId" IS NULL
   AND bet.code = v.code
   AND (bet."aliases" IS NULL OR cardinality(bet."aliases") = 0);
