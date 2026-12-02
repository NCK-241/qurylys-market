CREATE TABLE IF NOT EXISTS saved_data (
 user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, data TEXT NOT NULL,
 PRIMARY KEY(user_id,kind)
);
CREATE TABLE IF NOT EXISTS reviews (
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 product_id INTEGER NOT NULL REFERENCES products(id), rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
 body TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 0, placed INTEGER NOT NULL, UNIQUE(user_id,product_id)
);
CREATE TABLE IF NOT EXISTS product_relations (
 product_id INTEGER NOT NULL REFERENCES products(id), related_id INTEGER NOT NULL REFERENCES products(id),
 PRIMARY KEY(product_id,related_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS promotions (
 code TEXT PRIMARY KEY, percent INTEGER NOT NULL CHECK(percent BETWEEN 1 AND 90),
 minimum INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS order_history (
 id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), status TEXT NOT NULL, placed INTEGER NOT NULL
);
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN promo_code TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS order_discounts (order_id INTEGER PRIMARY KEY REFERENCES orders(id),amount INTEGER NOT NULL DEFAULT 0,code TEXT NOT NULL DEFAULT '');
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS record_new_order AFTER INSERT ON orders BEGIN
 INSERT INTO order_history(order_id,status,placed) VALUES(NEW.id,NEW.status,NEW.placed);
END;
--> statement-breakpoint
INSERT INTO order_history(order_id,status,placed)
 SELECT id,status,placed FROM orders WHERE NOT EXISTS
 (SELECT 1 FROM order_history WHERE order_history.order_id=orders.id);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS record_order_status AFTER UPDATE OF status ON orders
WHEN NEW.status != OLD.status BEGIN
 INSERT INTO order_history(order_id,status,placed) VALUES(NEW.id,NEW.status,unixepoch());
END;
--> statement-breakpoint
INSERT OR IGNORE INTO product_relations(product_id,related_id)
 SELECT tiles.id,mix.id FROM products tiles, products mix
 WHERE json_extract(tiles.data,'$.group')=5 AND json_extract(mix.data,'$.name') LIKE '%желім%';
INSERT OR IGNORE INTO product_relations(product_id,related_id)
 SELECT wall.id,fixing.id FROM products wall, products fixing
 WHERE json_extract(wall.data,'$.group')=2 AND json_extract(fixing.data,'$.group')=8;
