import json
import re
import time

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field


class SavedData(BaseModel):
    data: list = Field(max_length=100)


class ReviewData(BaseModel):
    product_id: int
    rating: int = Field(ge=1, le=5)
    body: str = Field(min_length=3, max_length=1500)


class Promotion(BaseModel):
    code: str = Field(min_length=3, max_length=30, pattern=r"^[A-Za-z0-9_-]+$")
    percent: int = Field(ge=1, le=90)
    minimum: int = Field(ge=0, le=100000000)
    expires: int = Field(gt=0)
    active: bool = True


def validate_saved(kind, data):
    if kind == "favorites":
        if any(type(item) is not int or item < 1 for item in data):
            raise HTTPException(422, "Тауарларды тексеріңіз.")
        return list(dict.fromkeys(data))
    for item in data:
        if not isinstance(item, dict):
            raise HTTPException(422, "Деректерді тексеріңіз.")
        if kind == "addresses":
            limits = {"id": (1, 80), "label": (1, 80), "city": (2, 60), "address": (4, 200),
                      "phone": (10, 24), "customer": (2, 80)}
        else:
            limits = {"id": (1, 80), "name": (1, 100)}
            rows = item.get("items")
            if not isinstance(rows, dict) or not rows or len(rows) > 100:
                raise HTTPException(422, "Смета тауарларын тексеріңіз.")
            if any(not re.fullmatch(r"[1-9][0-9]{0,8}", str(key)) or type(value) is not int or not 1 <= value <= 100000
                   for key, value in rows.items()):
                raise HTTPException(422, "Смета мөлшерін тексеріңіз.")
        for key, (minimum, maximum) in limits.items():
            if not isinstance(item.get(key), str) or not minimum <= len(item[key].strip()) <= maximum:
                raise HTTPException(422, "Сақталатын деректерді тексеріңіз.")
        if set(item) != set(limits) | ({"items"} if kind == "projects" else set()):
            raise HTTPException(422, "Деректер құрылымын тексеріңіз.")
    return data


def promotion_discount(connection, code, subtotal):
    if not code.strip():
        return 0
    row = connection.execute("SELECT * FROM promotions WHERE code=? AND active=1 AND expires>?",
                             (code.strip().upper(), int(time.time()))).fetchone()
    if not row or subtotal < row["minimum"]:
        raise HTTPException(422, "Промокод жарамсыз немесе тапсырыс сомасы жеткіліксіз.")
    return subtotal * row["percent"] // 100


def validate_status_change(connection, order_id, status, admin):
    if status not in {"new", "confirmed", "ready", "completed", "cancelled"}:
        raise HTTPException(422, "Тапсырыс күйін тексеріңіз.")
    current=connection.execute("SELECT * FROM orders WHERE id=?",(order_id,)).fetchone()
    if not current:
        raise HTTPException(404,"Тапсырыс табылмады.")
    if admin and current["status"] in {"completed","cancelled"} and current["status"]!=status:
        raise HTTPException(409,"Бұл тапсырыстың күйі жабылған.")
    return current


def admin_statistics(connection):
    summary = dict(connection.execute("""SELECT COUNT(*) AS orders,
        COALESCE(SUM(CASE WHEN status='completed' THEN subtotal-COALESCE((SELECT amount FROM order_discounts WHERE order_id=orders.id),0) ELSE 0 END),0) AS revenue,
        COALESCE(SUM(CASE WHEN status='new' THEN 1 ELSE 0 END),0) AS new_orders FROM orders""").fetchone())
    popular = [dict(row) for row in connection.execute("""SELECT json_extract(item.value,'$.id') AS id,
        json_extract(item.value,'$.name') AS name,SUM(json_extract(item.value,'$.quantity')) AS quantity
        FROM orders,json_each(orders.items) AS item WHERE status='completed' GROUP BY 1 ORDER BY quantity DESC LIMIT 5""")]
    low = [json.loads(row['data']) for row in connection.execute(
        "SELECT data FROM products WHERE json_extract(data,'$.stock')<=10 ORDER BY json_extract(data,'$.stock')")]
    return {**summary, 'popular': popular, 'low_stock': low}


def install(app, db, user_for):
    @app.get("/api/saved/{kind}")
    def get_saved(kind: str, request: Request):
        if kind not in {"favorites", "addresses", "projects"}:
            raise HTTPException(404)
        with db() as connection:
            user = user_for(connection, request)
            row = connection.execute("SELECT data FROM saved_data WHERE user_id=? AND kind=?", (user["id"], kind)).fetchone()
            return json.loads(row["data"]) if row else []

    @app.put("/api/saved/{kind}")
    def save(kind: str, form: SavedData, request: Request):
        if kind not in {"favorites", "addresses", "projects"}:
            raise HTTPException(404)
        data = validate_saved(kind, form.data)
        with db() as connection:
            user = user_for(connection, request)
            connection.execute("INSERT INTO saved_data VALUES(?,?,?) ON CONFLICT(user_id,kind) DO UPDATE SET data=excluded.data",
                               (user["id"], kind, json.dumps(data)))
        return data

    @app.get("/api/reviews/{product_id}")
    def reviews(product_id: int):
        with db() as connection:
            return [dict(row) for row in connection.execute("""SELECT reviews.id,product_id,rating,body,placed,users.name FROM reviews
                JOIN users ON users.id=reviews.user_id WHERE product_id=? AND approved=1 ORDER BY placed DESC""", (product_id,))]

    @app.post("/api/reviews", status_code=201)
    def review(form: ReviewData, request: Request):
        with db() as connection:
            user = user_for(connection, request)
            eligible = connection.execute("""SELECT 1 FROM orders, json_each(orders.items) AS item
                WHERE user_id=? AND status='completed' AND json_extract(item.value,'$.id')=? LIMIT 1""",
                (user["id"], form.product_id)).fetchone()
            if not eligible:
                raise HTTPException(403, "Пікірді аяқталған тапсырыстағы тауарға қалдыруға болады.")
            if len(form.body.strip()) < 3:
                raise HTTPException(422)
            connection.execute("""INSERT INTO reviews(user_id,product_id,rating,body,placed) VALUES(?,?,?,?,?)
                ON CONFLICT(user_id,product_id) DO UPDATE SET rating=excluded.rating,body=excluded.body,
                placed=excluded.placed,approved=0""",
                (user["id"], form.product_id, form.rating, form.body.strip(), int(time.time())))
        return {"ok": True}

    @app.get("/api/admin/reviews")
    def admin_reviews(request: Request):
        with db() as connection:
            user_for(connection, request, admin=True)
            return [dict(row) for row in connection.execute("""SELECT reviews.*,users.name FROM reviews
                JOIN users ON users.id=reviews.user_id ORDER BY approved,placed DESC""")]

    @app.patch("/api/admin/reviews/{review_id}")
    def moderate(review_id: int, request: Request, approved: bool):
        with db() as connection:
            user_for(connection, request, admin=True)
            if not connection.execute("UPDATE reviews SET approved=? WHERE id=?", (int(approved), review_id)).rowcount:
                raise HTTPException(404)
        return {"ok": True}

    @app.get("/api/admin/promotions")
    def promos(request: Request):
        with db() as connection:
            user_for(connection, request, admin=True)
            return [dict(row) for row in connection.execute("SELECT * FROM promotions ORDER BY code")]

    @app.put("/api/admin/promotions")
    def promo(form: Promotion, request: Request):
        with db() as connection:
            user_for(connection, request, admin=True)
            connection.execute("""INSERT INTO promotions VALUES(?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET
                percent=excluded.percent,minimum=excluded.minimum,expires=excluded.expires,active=excluded.active""",
                (form.code.upper(), form.percent, form.minimum, form.expires, int(form.active)))
        return {"ok": True}

    @app.get("/api/admin/stats")
    def stats(request: Request):
        with db() as connection:
            user_for(connection, request, admin=True)
            return admin_statistics(connection)

    @app.post("/api/orders/{order_id}/repeat")
    def repeat_order(order_id: int, request: Request):
        with db() as connection:
            user = user_for(connection, request)
            row = connection.execute("SELECT items FROM orders WHERE id=? AND user_id=?", (order_id,user["id"])).fetchone()
            if not row:
                raise HTTPException(404,"Тапсырыс табылмады.")
            requested = {int(item["id"]):item["quantity"] for item in json.loads(row["items"])}
            current = {}
            for product_id, quantity in requested.items():
                item = connection.execute("SELECT data FROM products WHERE id=?",(product_id,)).fetchone()
                if item:
                    product = json.loads(item["data"])
                    if product["stock"]:
                        current[product_id] = min(quantity,product["stock"])
            return {"items":current}

    @app.post("/api/promotions/check")
    def check_promotion(request: Request, form: dict):
        subtotal = form.get("subtotal")
        code = form.get("code")
        if type(subtotal) is not int or subtotal < 0 or not isinstance(code, str):
            raise HTTPException(422,"Деректерді тексеріңіз.")
        with db() as connection:
            return {"discount": promotion_discount(connection, code, subtotal)}
