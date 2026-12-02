CREATE TABLE users (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer'
);
--> statement-breakpoint
CREATE TABLE sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX sessions_expiry ON sessions(expires);
--> statement-breakpoint
CREATE TABLE products (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE orders (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), placed INTEGER NOT NULL,
  customer TEXT NOT NULL, phone TEXT NOT NULL, method TEXT NOT NULL, address TEXT NOT NULL,
  shipping INTEGER NOT NULL, subtotal INTEGER NOT NULL, items TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new'
);
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN city TEXT NOT NULL DEFAULT 'Қызылорда';
--> statement-breakpoint
CREATE INDEX orders_customer ON orders(user_id, id DESC);
--> statement-breakpoint
CREATE TRIGGER reserve_market_stock BEFORE INSERT ON orders BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM json_each(NEW.items) AS item
    LEFT JOIN products ON products.id = json_extract(item.value, '$.id')
    WHERE products.id IS NULL OR json_extract(item.value,'$.quantity') > json_extract(products.data,'$.stock')
       OR json_extract(item.value,'$.price') != json_extract(products.data,'$.price')
       OR json_extract(item.value,'$.weight') != json_extract(products.data,'$.weight')
  ) THEN RAISE(ABORT, 'market_stock_changed') END;
  UPDATE products SET data = json_set(data,'$.stock',json_extract(data,'$.stock') - (
    SELECT json_extract(item.value,'$.quantity') FROM json_each(NEW.items) AS item
    WHERE json_extract(item.value,'$.id') = products.id
  )) WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(NEW.items));
END;
--> statement-breakpoint
CREATE TRIGGER release_market_stock AFTER UPDATE OF status ON orders
WHEN NEW.status = 'cancelled' AND OLD.status != 'cancelled' BEGIN
  UPDATE products SET data = json_set(data,'$.stock',json_extract(data,'$.stock') + (
    SELECT json_extract(item.value,'$.quantity') FROM json_each(NEW.items) AS item
    WHERE json_extract(item.value,'$.id') = products.id
  )) WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(NEW.items));
END;
