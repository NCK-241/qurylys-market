CREATE TABLE IF NOT EXISTS saved_data (
 user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, data TEXT NOT NULL,
 PRIMARY KEY(user_id,kind)
);
CREATE TABLE IF NOT EXISTS reviews (
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 product_id INTEGER NOT NULL REFERENCES products(id), rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
 body TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 0, placed INTEGER NOT NULL, UNIQUE(user_id,product_id)
);
CREATE TABLE IF NOT EXISTS promotions (
 code TEXT PRIMARY KEY, percent INTEGER NOT NULL CHECK(percent BETWEEN 1 AND 90),
 minimum INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS product_relations (
 product_id INTEGER NOT NULL REFERENCES products(id), related_id INTEGER NOT NULL REFERENCES products(id),
 PRIMARY KEY(product_id,related_id)
);
CREATE TABLE IF NOT EXISTS order_discounts (order_id INTEGER PRIMARY KEY REFERENCES orders(id),amount INTEGER NOT NULL DEFAULT 0,code TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS order_history (
 id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), status TEXT NOT NULL, placed INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS record_new_order AFTER INSERT ON orders BEGIN
 INSERT INTO order_history(order_id,status,placed) VALUES(NEW.id,NEW.status,NEW.placed);
END;
CREATE TRIGGER IF NOT EXISTS record_order_status AFTER UPDATE OF status ON orders
WHEN NEW.status != OLD.status BEGIN
 INSERT INTO order_history(order_id,status,placed) VALUES(NEW.id,NEW.status,unixepoch());
END;
CREATE TRIGGER IF NOT EXISTS restore_stock_on_cancel AFTER UPDATE OF status ON orders
WHEN NEW.status='cancelled' AND OLD.status!='cancelled' BEGIN
 UPDATE products SET data=json_set(data,'$.stock',json_extract(data,'$.stock')+(
  SELECT json_extract(item.value,'$.quantity') FROM json_each(NEW.items) AS item
  WHERE json_extract(item.value,'$.id')=products.id
 )) WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(NEW.items));
END;
