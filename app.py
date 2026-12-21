import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import time
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
import features

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("QURYLYS_DB", ROOT / "data" / "market.sqlite3"))
DEMO_DATABASE = ROOT / "demo" / "market.sqlite3"
CATALOG = json.loads((ROOT / "dist" / "catalog.json").read_text(encoding="utf-8"))
SESSION_AGE = 7 * 24 * 3600
STATUSES = ("new", "confirmed", "ready", "completed", "cancelled")


@contextmanager
def db():
    connection = sqlite3.connect(DATA, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    connection.execute("PRAGMA busy_timeout=10000")
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1)
    return salt + ":" + digest.hex()


def install_demo_database():
    custom_setup = any(name in os.environ for name in (
        "QURYLYS_DB", "QURYLYS_ADMIN_EMAIL", "QURYLYS_ADMIN_PASSWORD"
    ))
    if custom_setup or DATA.exists() or not DEMO_DATABASE.is_file():
        return
    with tempfile.NamedTemporaryFile(dir=DATA.parent, delete=False) as temp:
        temporary = Path(temp.name)
    try:
        shutil.copyfile(DEMO_DATABASE, temporary)
        try:
            os.link(temporary, DATA)
        except FileExistsError:
            pass
    finally:
        temporary.unlink()


@asynccontextmanager
async def lifespan(app):
    DATA.parent.mkdir(parents=True, exist_ok=True)
    install_demo_database()
    with db() as connection:
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
                password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer'
            );
            CREATE TABLE IF NOT EXISTS sessions (
                hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS orders (
                id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), placed INTEGER NOT NULL,
                customer TEXT NOT NULL, phone TEXT NOT NULL, method TEXT NOT NULL, address TEXT NOT NULL,
                shipping INTEGER NOT NULL, subtotal INTEGER NOT NULL, items TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'new', city TEXT NOT NULL DEFAULT ''
            );
        """)
        order_columns = {row["name"] for row in connection.execute("PRAGMA table_info(orders)")}
        if "city" not in order_columns:
            connection.execute("ALTER TABLE orders ADD COLUMN city TEXT NOT NULL DEFAULT ''")
        if "discount" not in order_columns:
            connection.execute("ALTER TABLE orders ADD COLUMN discount INTEGER NOT NULL DEFAULT 0")
            connection.execute("ALTER TABLE orders ADD COLUMN promo_code TEXT NOT NULL DEFAULT ''")
        connection.execute("CREATE TABLE IF NOT EXISTS order_discounts(order_id INTEGER PRIMARY KEY REFERENCES orders(id),amount INTEGER NOT NULL DEFAULT 0,code TEXT NOT NULL DEFAULT '')")
        for order in connection.execute("SELECT id,discount,promo_code FROM orders WHERE discount>0 OR promo_code!=''"):
            connection.execute("INSERT OR IGNORE INTO order_discounts VALUES(?,?,?)",(order["id"],order["discount"],order["promo_code"]))
        product_ids = {row[0] for row in connection.execute("SELECT id FROM products")}
        catalog_ids = {item["id"] for item in CATALOG["products"]}
        if not product_ids.intersection(catalog_ids):
            connection.executemany("INSERT OR IGNORE INTO products VALUES (?,?)",
                                   [(item["id"], json.dumps(item)) for item in CATALOG["products"]])
        connection.executescript((ROOT / "features.sql").read_text(encoding="utf-8"))
        connection.execute("""INSERT INTO order_history(order_id,status,placed)
            SELECT id,status,placed FROM orders WHERE NOT EXISTS
            (SELECT 1 FROM order_history WHERE order_id=orders.id)""")
        for product in CATALOG["products"]:
            if product["group"] == 5:
                related = [item for item in CATALOG["products"] if item["id"] != product["id"] and ("желім" in item["name"].lower() or "затир" in item["name"].lower())]
            elif product["group"] == 2:
                related = [item for item in CATALOG["products"] if item["group"] == 8]
            else:
                related = []
            if related:
                connection.executemany("INSERT OR IGNORE INTO product_relations VALUES (?,?)",
                                       [(product["id"], item["id"]) for item in related[:4]])
        admin = os.environ.get("QURYLYS_ADMIN_EMAIL", "admin@qurylys.local").strip().lower()
        if not connection.execute("SELECT 1 FROM users WHERE role='admin'").fetchone():
            if connection.execute("SELECT 1 FROM users WHERE email=?", (admin,)).fetchone():
                raise RuntimeError("QURYLYS_ADMIN_EMAIL is already assigned to a customer")
            password = os.environ.get("QURYLYS_ADMIN_PASSWORD") or secrets.token_urlsafe(15)
            connection.execute("INSERT INTO users(email,name,password,role) VALUES(?,?,?,'admin')",
                               (admin, "Әкімші", password_hash(password)))
            if "QURYLYS_ADMIN_PASSWORD" not in os.environ:
                print(f"Local administrator: {admin} / {password}", flush=True)
    yield


app = FastAPI(title="Qurylys Market API", lifespan=lifespan)


class Login(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=128)


class Register(Login):
    name: str = Field(min_length=2, max_length=80)


class Order(BaseModel):
    customer: str = Field(min_length=2, max_length=80)
    phone: str = Field(min_length=10, max_length=24)
    method: Literal["pickup", "delivery"]
    address: str = Field(default="", max_length=200)
    city: str = Field(default="Қызылорда", min_length=2, max_length=60)
    items: dict[int, int] = Field(min_length=1, max_length=100)
    promo_code: str = Field(default="", max_length=30)


class ProductUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    spec: str = Field(min_length=1, max_length=240)
    description: str = Field(min_length=1, max_length=1000)
    group: int = Field(ge=1, lt=len(CATALOG["groups"]))
    price: int = Field(gt=0, le=100000000)
    stock: int = Field(ge=0, le=1000000)
    unit: str = Field(min_length=1, max_length=40)
    weight: float = Field(gt=0, le=10000)
    coverage: float = Field(ge=0, le=10000)


class StatusUpdate(BaseModel):
    status: Literal["new", "confirmed", "ready", "completed", "cancelled"]


_PUBLIC_SHOWCASE_IDENTITIES = frozenset(("demo-admin@qurylys.example", "demo-buyer@qurylys.example"))


def public_demo_blocked(email):
    return os.environ.get("QURYLYS_PRIVATE_ACCOUNTS") == "1" and email in _PUBLIC_SHOWCASE_IDENTITIES


def user_for(connection, request, admin=False):
    token = request.cookies.get("qm_session")
    user = None
    if token:
        key = hashlib.sha256(token.encode()).hexdigest()
        user = connection.execute("""SELECT users.id,email,name,role FROM users JOIN sessions
            ON users.id=sessions.user_id WHERE sessions.hash=? AND expires>?""", (key, int(time.time()))).fetchone()
    if user is not None and public_demo_blocked(user["email"]):
        user = None
    if not user:
        raise HTTPException(401, "Аккаунтқа кіріңіз.")
    if admin and user["role"] != "admin":
        raise HTTPException(403, "Әкімші рұқсаты қажет.")
    return dict(user)


def start_session(connection, request, response, user_id):
    old = request.cookies.get("qm_session")
    if old:
        connection.execute("DELETE FROM sessions WHERE hash=?", (hashlib.sha256(old.encode()).hexdigest(),))
    token = secrets.token_urlsafe(32)
    connection.execute("DELETE FROM sessions WHERE expires <= ?", (int(time.time()),))
    connection.execute("INSERT INTO sessions VALUES(?,?,?)",
                       (hashlib.sha256(token.encode()).hexdigest(), user_id, int(time.time()) + SESSION_AGE))
    response.set_cookie("qm_session", token, max_age=SESSION_AGE, httponly=True, samesite="lax",
                        secure=request.url.scheme == "https")


@app.get("/api/catalog")
def catalog():
    with db() as connection:
        return {"groups": CATALOG["groups"], "products": [json.loads(row["data"]) for row in
                connection.execute("SELECT data FROM products ORDER BY id")]}


@app.get("/api/related/{product_id}")
def related_products(product_id: int):
    with db() as connection:
        return [json.loads(row["data"]) for row in connection.execute("""SELECT products.data FROM product_relations
            JOIN products ON products.id=product_relations.related_id WHERE product_relations.product_id=? ORDER BY products.id LIMIT 4""", (product_id,))]


@app.post("/api/register", status_code=201)
def register(form: Register, request: Request, response: Response):
    if os.environ.get("QURYLYS_PUBLIC_SHOWCASE") == "1":
        raise HTTPException(403, "Бұл оқу витринасында жеке тіркелу жабық. Демо-аккаунтты пайдаланыңыз.")
    email, name = form.email.strip().lower(), form.name.strip()
    if len(name) < 2 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise HTTPException(422, "Аты мен электрондық поштаңызды тексеріңіз.")
    with db() as connection:
        try:
            cursor = connection.execute("INSERT INTO users(email,name,password) VALUES(?,?,?)",
                                        (email, name, password_hash(form.password)))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Бұл электрондық пошта тіркелген.")
        start_session(connection, request, response, cursor.lastrowid)
    return {"name": name, "email": email, "role": "customer"}


@app.post("/api/login")
def login(form: Login, request: Request, response: Response):
    with db() as connection:
        row = connection.execute("SELECT * FROM users WHERE email=?", (form.email.strip().lower(),)).fetchone()
        if row is not None and public_demo_blocked(row["email"]):
            row = None
        stored = row["password"] if row else ("0" * 32 + ":" + "0" * 128)
        calculated = password_hash(form.password, stored.split(":")[0])
        if not hmac.compare_digest(stored, calculated) or row is None:
            raise HTTPException(401, "Электрондық пошта немесе құпиясөз қате.")
        start_session(connection, request, response, row["id"])
        return {key: row[key] for key in ("name", "email", "role")}


@app.post("/api/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get("qm_session")
    if token:
        with db() as connection:
            connection.execute("DELETE FROM sessions WHERE hash=?", (hashlib.sha256(token.encode()).hexdigest(),))
    response.delete_cookie("qm_session")
    return {"ok": True}


@app.get("/api/me")
def me(request: Request):
    with db() as connection:
        return user_for(connection, request)


def serialize_order(row, connection=None):
    order = dict(row)
    order["items"] = json.loads(order["items"])
    discount=connection.execute("SELECT amount,code FROM order_discounts WHERE order_id=?",(order["id"],)).fetchone() if connection is not None else None
    order["discount"] = discount["amount"] if discount else 0
    order["promo_code"] = discount["code"] if discount else ""
    order["total"] = order["subtotal"] + order["shipping"] - order["discount"]
    if connection is not None:
        order["history"] = [dict(entry) for entry in connection.execute(
            "SELECT status,placed FROM order_history WHERE order_id=? ORDER BY id", (order["id"],))]
    order["number"] = f'QM-{order["id"]:05d}'
    return order


@app.get("/api/orders")
def orders(request: Request):
    with db() as connection:
        user = user_for(connection, request)
        return [serialize_order(row, connection) for row in connection.execute(
            "SELECT * FROM orders WHERE user_id=? ORDER BY id DESC", (user["id"],))]


@app.post("/api/orders", status_code=201)
def place_order(form: Order, request: Request):
    customer, phone, address, city = form.customer.strip(), form.phone.strip(), form.address.strip(), form.city.strip()
    if os.environ.get("QURYLYS_PUBLIC_SHOWCASE") == "1":
        customer, phone, city, address = "Үлгі алушы", "+7 000 000 00 00", "Үлгі қала", "Оқу көшесі, 1"
    if len(customer) < 2 or not re.fullmatch(r"\+?[0-9() -]+", phone) or not 10 <= len(re.sub(r"\D", "", phone)) <= 15:
        raise HTTPException(422, "Аты мен телефон нөмірін тексеріңіз.")
    if len(city) < 2:
        raise HTTPException(422, "Қаланы таңдаңыз.")
    if form.method == "delivery" and len(address) < 4:
        raise HTTPException(422, "Жеткізу мекенжайын енгізіңіз.")
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        user = user_for(connection, request)
        items, subtotal, weight = [], 0, 0
        for product_id, quantity in form.items.items():
            row = connection.execute("SELECT data FROM products WHERE id=?", (product_id,)).fetchone()
            item = json.loads(row["data"]) if row else None
            if not item or quantity < 1 or quantity > item["stock"]:
                raise HTTPException(409, "Себеттегі тауардың қолжетімді мөлшерін тексеріңіз.")
            item["stock"] -= quantity
            connection.execute("UPDATE products SET data=? WHERE id=?", (json.dumps(item), product_id))
            items.append(dict(id=product_id, name=item["name"], unit=item["unit"], price=item["price"], quantity=quantity))
            subtotal += item["price"] * quantity
            weight += item["weight"] * quantity
        shipping = 0 if form.method == "pickup" else (2500 if weight <= 100 else 5000 if weight <= 500 else 9000)
        discount = features.promotion_discount(connection, form.promo_code, subtotal)
        cursor = connection.execute("""INSERT INTO orders(user_id,placed,customer,phone,method,address,shipping,subtotal,items,city)
            VALUES(?,?,?,?,?,?,?,?,?,?)""", (user["id"], int(time.time()), customer, phone, form.method,
            address if form.method == "delivery" else "", shipping, subtotal, json.dumps(items), city))
        connection.execute("INSERT INTO order_discounts VALUES(?,?,?)",(cursor.lastrowid,discount,form.promo_code.strip().upper()))
        return serialize_order(connection.execute("SELECT * FROM orders WHERE id=?", (cursor.lastrowid,)).fetchone(), connection)


@app.get("/api/admin/orders")
def admin_orders(request: Request):
    with db() as connection:
        user_for(connection, request, admin=True)
        return [serialize_order(row, connection) for row in connection.execute("""SELECT orders.*, users.email FROM orders
            JOIN users ON orders.user_id=users.id ORDER BY orders.id DESC""")]


@app.patch("/api/admin/orders/{order_id}")
def update_order(order_id: int, form: StatusUpdate, request: Request):
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        user_for(connection, request, admin=True)
        row = connection.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Тапсырыс табылмады.")
        if row["status"] in {"completed", "cancelled"} and form.status != row["status"]:
            raise HTTPException(409, "Аяқталған немесе тоқтатылған тапсырыстың күйі өзгермейді.")
        connection.execute("UPDATE orders SET status=? WHERE id=?", (form.status, order_id))
        return serialize_order(connection.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone(), connection)


@app.post("/api/admin/products", status_code=201)
@app.put("/api/admin/products/{product_id}")
def save_product(form: ProductUpdate, request: Request, product_id: int | None = None):
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        user_for(connection, request, admin=True)
        image = None
        if product_id is not None:
            row = connection.execute("SELECT data FROM products WHERE id=?", (product_id,)).fetchone()
            if not row:
                raise HTTPException(404, "Тауар табылмады.")
            image = json.loads(row["data"])["image"]
        else:
            product_id = connection.execute("SELECT COALESCE(MAX(id),100)+1 FROM products").fetchone()[0]
        item = dict(id=product_id, image=image, **form.model_dump())
        connection.execute("INSERT OR REPLACE INTO products VALUES(?,?)", (product_id, json.dumps(item)))
        return item


@app.get("/health")
def health_check():
    return {"status": "ok", "public_demo": os.environ.get("QURYLYS_PUBLIC_SHOWCASE") == "1"}

@app.get("/demo-info.js", include_in_schema=False)
def demo_information():
    enabled = os.environ.get("QURYLYS_PUBLIC_SHOWCASE") == "1" and os.environ.get("QURYLYS_PRIVATE_ACCOUNTS") != "1"
    payload = ({"admin": "demo-admin@qurylys.example", "buyer": "demo-buyer@qurylys.example", "password": "QurylysShowcase26!"} if enabled else None)
    return Response("window.QM_SHOWCASE = " + json.dumps(payload) + ";", media_type="application/javascript", headers={"Cache-Control": "no-store"})

features.install(app, db, user_for)

app.mount("/", StaticFiles(directory=ROOT / "dist", html=True), name="store")
