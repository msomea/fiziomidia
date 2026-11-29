// src/pages/forum/PostDetailPage.jsx
import React, { useEffect, useState, useCallback } from "react";
import { useParams } from "react-router";
import { useAuth } from "../../contexts/AuthContext";
import { useForum } from "../../contexts/ForumContext";
import { fetchPostById, updatePost as updatePostApi } from "../../api/forum";
import { Loader2 } from "lucide-react";
import { toast } from "react-hot-toast";
import PostVote from "../../components/forum/PostVote";
import CommentsSection from "../../components/forum/CommentsSection";
import { getSocket } from "../../socket";
import { t } from "i18next";

const buildCommentTree = (comments = []) => {
  const map = {};
  const roots = [];

  comments.forEach((c) => {
    map[c._id] = { ...c, replies: [] };
  });

  comments.forEach((c) => {
    if (c.parentComment && map[c.parentComment]) {
      map[c.parentComment].replies.push(map[c._id]);
    } else {
      roots.push(map[c._id]);
    }
  });

  return roots;
};

const PostDetailPage = () => {
  const { id } = useParams();
  const { user } = useAuth();
  const { updatePost } = useForum();

  const [post, setPost] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [editImage, setEditImage] = useState(null);
  const [editImagePreview, setEditImagePreview] = useState(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [saving, setSaving] = useState(false);

  const socket = getSocket();

  const canEdit =
    user && user._id && (user.role === "admin" || user._id === post?.author?._id);

  const fetchPost = useCallback(async () => {
    setLoading(true);
    try {
      const p = await fetchPostById(id);

      const nestedComments = buildCommentTree(p.comments || []);
      const normalizedPost = { ...p, comments: nestedComments };

      setPost(normalizedPost);
      updatePost(normalizedPost);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load post");
    } finally {
      setLoading(false);
    }
  }, [id, updatePost]);

  useEffect(() => {
    if (!id) return;

    fetchPost();
    socket.emit("joinPostRoom", id);

    return () => {
      socket.emit("leavePostRoom", id);
    };
  }, [id, socket, fetchPost]);

  const handleEditStart = () => {
    setEditTitle(post.title);
    setEditBody(post.body);
    setEditImage(null);
    setEditImagePreview(null);
    setRemoveImage(false);
    setIsEditing(true);
  };

  const handleEditImageChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      return toast.error(t("invalid_image_type"));
    }
    if (file.size > 2 * 1024 * 1024) {
      return toast.error(t("image_size_limit"));
    }

    setEditImage(file);
    setEditImagePreview(URL.createObjectURL(file));
    setRemoveImage(false);
  };

  const handleRemoveImage = () => {
    setEditImage(null);
    setEditImagePreview(null);
    setRemoveImage(true);
  };

  const handleEditCancel = () => {
    setEditImage(null);
    setEditImagePreview(null);
    setRemoveImage(false);
    setIsEditing(false);
  };

  const handleEditSave = async () => {
    setSaving(true);
    try {
      const data = {
        title: editTitle,
        body: editBody,
      };
      if (removeImage) data.removeImage = "true";

      const updatedPostData = await updatePostApi(id, data, editImage);

      const updatedPost = {
        ...updatedPostData.post,
        comments: buildCommentTree(updatedPostData.post.comments || []),
      };

      setPost(updatedPost);
      updatePost(updatedPost);
      toast.success("Post updated successfully");
      setEditImage(null);
      setEditImagePreview(null);
      setRemoveImage(false);
      setIsEditing(false);
    } catch (err) {
      console.error(err);
      toast.error("Failed to update post");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-alice">
        <Loader2 className="w-12 h-12 text-caribbean animate-spin" />
        <p className="mt-4 text-caribbean font-medium animate-pulse">
          {t("loading_posts")}
        </p>
      </div>
    );
  }

  if (!post) {
    return (
      <p className="text-center text-gray-500 mt-24">
        Post not found
      </p>
    );
  }

  return (
    <div className="max-w-3xl mt-24 mx-auto px-4">
      <div className="bg-white text-black rounded-2xl shadow-lg p-6 md:p-8 transition-all">
        
        <div className="flex justify-between items-start gap-6">
          <div className="flex-1">

            {/* Title */}
            {isEditing ? (
              <input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full text-3xl font-bold border p-3 rounded-lg mb-4"
              />
            ) : (
              <h1 className="text-3xl font-bold text-caribbean mb-4 leading-tight">
                {post.title}
              </h1>
            )}

            {/* ✅ Centered Image */}
            {isEditing ? (
              <div className="my-6">
                {editImagePreview ? (
                  <div className="flex justify-center">
                    <div className="w-full max-w-2xl rounded-2xl overflow-hidden bg-gray-100 shadow-sm">
                      <img
                        src={editImagePreview}
                        alt="Preview"
                        className="w-full object-contain max-h-[600px]"
                      />
                    </div>
                  </div>
                ) : !removeImage && post.image?.url ? (
                  <div className="flex justify-center">
                    <div className="w-full max-w-2xl rounded-2xl overflow-hidden bg-gray-100 shadow-sm">
                      <img
                        src={post.image.url}
                        alt="Post"
                        className="w-full object-contain max-h-[600px]"
                      />
                    </div>
                  </div>
                ) : null}

                <div className="flex items-center gap-3 mt-3">
                  <label className="text-sm px-4 py-1.5 bg-gray-200 rounded-lg hover:bg-gray-300 transition cursor-pointer">
                    {post.image?.url && !removeImage ? t("replace_image") : t("upload_image_optional")}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleEditImageChange}
                      className="hidden"
                    />
                  </label>
                  {(post.image?.url || editImagePreview) && !editImagePreview && (
                    <button
                      type="button"
                      onClick={handleRemoveImage}
                      className="text-sm px-4 py-1.5 bg-red-100 text-red-600 rounded-lg hover:bg-red-200 transition"
                    >
                      {t("remove_image")}
                    </button>
                  )}
                  {editImagePreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditImage(null);
                        setEditImagePreview(null);
                      }}
                      className="text-sm px-4 py-1.5 bg-gray-200 rounded-lg hover:bg-gray-300 transition"
                    >
                      {t("cancel")}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              post.image?.url && (
                <div className="flex justify-center my-6">
                  <div className="w-full max-w-2xl rounded-2xl overflow-hidden bg-gray-100 shadow-sm">
                    <img
                      src={post.image.url}
                      alt="Post"
                      className="w-full object-contain max-h-[600px]"
                    />
                  </div>
                </div>
              )
            )}

            {/* Body */}
            {isEditing ? (
              <textarea
                value={editBody}
                onChange={(e) => setEditBody(e.target.value)}
                className="w-full border p-4 rounded-lg mb-6 min-h-[180px]"
              />
            ) : (
              <p className="mt-2 mb-8 whitespace-pre-wrap break-words text-gray-800 leading-relaxed">
                {post.body}
              </p>
            )}

            {/* Edit Buttons */}
            {canEdit && !isEditing && (
              <button
                onClick={handleEditStart}
                className="text-sm px-4 py-1.5 bg-gray-200 rounded-lg hover:bg-gray-300 transition"
              >
                {t("edit_post")}
              </button>
            )}

            {isEditing && (
              <div className="flex gap-3">
                <button
                  onClick={handleEditSave}
                  disabled={saving}
                  className="text-sm px-4 py-1.5 bg-caribbean text-white rounded-lg hover:bg-tufts transition disabled:opacity-50 inline-flex items-center gap-2"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {saving ? t("saving") : t("save_changes")}
                </button>
                <button
                  onClick={handleEditCancel}
                  disabled={saving}
                  className="text-sm px-4 py-1.5 bg-gray-300 rounded-lg hover:bg-gray-400 transition disabled:opacity-50"
                >
                  {t("cancel")}
                </button>
              </div>
            )}
          </div>

          {/* Vote Column */}
          <div className="sticky top-24">
            <PostVote post={post} user={user} refreshPost={fetchPost} />
          </div>
        </div>

        {/* Divider */}
        <div className="border-t my-8"></div>

        {/* Comments */}
        <CommentsSection
          post={post}
          user={user}
          fetchPost={fetchPost}
          socket={socket}
        />
      </div>
    </div>
  );
};

export default PostDetailPage;