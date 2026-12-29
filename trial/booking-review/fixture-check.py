"""Inspect or change only the disposable database made by the RB-02 reviewer."""
from pathlib import Path
import json
import sqlite3
import sys
import time

dbfile = Path(sys.argv[1])
action = sys.argv[2]
root = Path(__file__).resolve().parents[2] / "var/trial/booking-review"
if not __debug__ or dbfile.resolve(strict=True) != dbfile or dbfile.parents[2] != root \
        or not dbfile.match(".run-*/fresh/rooms.db") or not dbfile.is_file():
    raise SystemExit("Expected a temporary reviewer database with Python checks enabled")
rows=[(1,'northbank','Oak Room','09:00','09:30'),(2,'northbank','Elm Room','10:00','10:30')]
with sqlite3.connect(dbfile.as_uri()+'?mode=rw',uri=True) as db:
    if action=='check':
        assert db.execute('select * from slots where studio=? order by id',('northbank',)).fetchall()==rows
        assert db.execute('select count(*) from memberships where studio=?',('northbank',)).fetchone()==(2,)
        assert db.execute('select count(*) from sessions where expires>?',(time.time(),)).fetchone()==(3,)
        assert db.execute("select id from slots where studio!='northbank'").fetchall()==[(3,)]
        print('Two exact Northbank slot records, two members, one foreign slot, three live sessions.')
    elif action=='empty':
        assert db.execute("delete from slots where studio='northbank'").rowcount==2
    elif action=='text':
        assert db.execute("update slots set room='<em>Canary</em>' where id=1").rowcount==1
    elif action=='revoke':
        assert db.execute("delete from memberships where member='alex'").rowcount==1
    elif action=='expire':
        assert db.execute("update sessions set expires=0 where member='sam'").rowcount==1
    elif action=='rows':
        db.row_factory=sqlite3.Row
        print(json.dumps([dict(row) for row in db.execute('select slot_id,member,reference from bookings order by slot_id')]))
    elif action=='schema':
        links=db.execute('pragma foreign_key_list(bookings)').fetchall()
        single=[db.execute('select name from pragma_index_info(?)',(i[1],)).fetchall()
                for i in db.execute('pragma index_list(bookings)') if i[2] and not i[4]]
        fields=db.execute('pragma table_info(bookings)').fetchall()
        assert ('slot_id','slots') in [(f[3],f[2]) for f in links]
        assert any(f[3]=='member' for f in links)
        assert [("slot_id",)] in single or [i[1] for i in fields if i[5]]==['slot_id']
        assert db.execute('pragma foreign_key_check').fetchall()==[]
        created = [row[0] for row in db.execute("select cast(strftime('%s', created_at) as integer) from bookings")]
        print(json.dumps({'created':created,'links':[(f[3],f[2]) for f in links], 'uniqueSlot':True}))
    elif action=='fail':
        db.execute("""create trigger review_error after insert on bookings
                     begin select abs(-9223372036854775808); end""")
    elif action=='restore':
        db.execute("drop trigger review_error")
    elif action=='lock':
        db.execute("begin immediate")
        print('ready',flush=True)
        sys.stdin.readline()
        db.rollback()
    else:
        raise ValueError('Unknown action')
