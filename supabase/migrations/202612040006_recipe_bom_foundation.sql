
-- =====================================================
-- 202612040006 RECIPE / BOM FOUNDATION
-- Menu recipes and ingredient quantities
-- =====================================================

BEGIN;

-- -----------------------------------------------------
-- 1. MENU RECIPES
-- -----------------------------------------------------

CREATE TABLE public.menu_recipes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,

    recipe_code text,
    name text NOT NULL,
    category text,
    description text,

    -- จำนวน portion ที่สูตรนี้ผลิตได้
    yield_servings numeric(14,3) NOT NULL DEFAULT 1
        CHECK (yield_servings > 0),

    is_active boolean NOT NULL DEFAULT true,

    created_by uuid NOT NULL
        REFERENCES auth.users(id),

    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT menu_recipes_org_id_unique
        UNIQUE (organization_id, id),

    CONSTRAINT menu_recipes_name_check
        CHECK (length(trim(name)) > 0),

    CONSTRAINT menu_recipes_code_unique
        UNIQUE (organization_id, recipe_code)
);


-- -----------------------------------------------------
-- 2. RECIPE INGREDIENT ITEMS
-- -----------------------------------------------------

CREATE TABLE public.menu_recipe_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,

    -- Quantity is stored in the ingredient's base unit
    quantity_base numeric(14,3) NOT NULL
        CHECK (quantity_base > 0),

    -- Snapshot of the ingredient base unit
    base_unit_code text NOT NULL
        REFERENCES public.units(code),

    notes text,

    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT menu_recipe_items_org_id_unique
        UNIQUE (organization_id, id),

    CONSTRAINT menu_recipe_items_recipe_fk
        FOREIGN KEY (organization_id, recipe_id)
        REFERENCES public.menu_recipes(organization_id, id)
        ON DELETE CASCADE,

    CONSTRAINT menu_recipe_items_ingredient_fk
        FOREIGN KEY (organization_id, ingredient_id)
        REFERENCES public.ingredients(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT menu_recipe_items_ingredient_unique
        UNIQUE (organization_id, recipe_id, ingredient_id)
);


-- -----------------------------------------------------
-- 3. INDEXES
-- -----------------------------------------------------

CREATE INDEX menu_recipes_org_active_idx
ON public.menu_recipes (
    organization_id,
    is_active,
    name
);

CREATE INDEX menu_recipe_items_recipe_idx
ON public.menu_recipe_items (
    organization_id,
    recipe_id
);

CREATE INDEX menu_recipe_items_ingredient_idx
ON public.menu_recipe_items (
    organization_id,
    ingredient_id
);


-- -----------------------------------------------------
-- 4. ROW LEVEL SECURITY
-- -----------------------------------------------------

ALTER TABLE public.menu_recipes
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.menu_recipe_items
ENABLE ROW LEVEL SECURITY;


CREATE POLICY "menu_recipes_select_members"
ON public.menu_recipes
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);


CREATE POLICY "menu_recipe_items_select_members"
ON public.menu_recipe_items
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);


REVOKE ALL ON TABLE
    public.menu_recipes,
    public.menu_recipe_items
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
    public.menu_recipes,
    public.menu_recipe_items
TO authenticated;


COMMIT;

-- =====================================================
-- FINISHED
-- =====================================================
